'use strict';

// ---------------------------------------------------------------------------
// MiNuvio · Debrid: ¿está cacheado? (entrega 2)
//
// Pregunta a los addons del perfil (PeLis, Peerflix AD…) por los streams de un
// título y decide, con las marcas de cada addon, si hay algo en castellano ya
// cacheado en AllDebrid:
//   ✅ hay un stream en castellano cacheado
//   ⏳ hay streams en castellano, pero ninguno cacheado
//   ❌ no hay streams en castellano
// En series se mira la temporada completa: la del siguiente episodio por ver
// (según el historial de Nuvio) o, si no se ha empezado, la primera.
//
// · Biblioteca: el estado en cada póster (se consulta al aparecer en pantalla y
//   se guarda un rato en el móvil, store 'adAvail').
// · Ficha (en cualquier pestaña): streams en castellano y botón "Cachear", que
//   llama a la dirección del propio addon (lo mismo que hace Nuvio al pulsar el
//   stream), o sube el hash a AllDebrid si el addon lo da. Avisa si tiene 0 fuentes.
// · Pestaña Debrid: buscar por título cualquier película o serie.
//
// Las reglas de cada addon están en avClassify: si cambian su formato, se ajusta ahí.
// ---------------------------------------------------------------------------

// Cuándo se vuelve a consultar (para gastar lo mínimo del límite de PeLis):
// · Cacheado: una vez cada 30 días (por si AllDebrid lo ha sacado de su caché), o con "Volver a comprobar".
// · Lo demás: cada vez más espaciado mientras no cambie (horas), y al momento si
//   PeLis lo añade (catálogos "Últimas añadidas") o si termina el cacheo que se
//   lanzó con "Cachear" (entonces pasa a cacheado sin preguntar a nadie).
// · Resumen de temporada: se rehace a las 12 h, pero solo pregunta por los
//   episodios que lo necesiten (p. ej. uno recién emitido).
// Interruptor (Ajustes): sin él, la app no pregunta nada a los addons por su cuenta.
// Desactivado por defecto: PeLis bloqueó 24 h la configuración por exceso de consultas.
const avEnabled = () => store.get('avOn') === true;

const AV_NEXT = { ok: [720], wait: [12, 24, 48, 96], none: [72, 168], err: [1] };
const AV_SEASON_TTL = 12 * 3600e3;
const AV_MEMO = 10 * 60e3;       // streams completos (solo en memoria)
const AV_ICON = { ok: '✅', wait: '⏳', none: '❌', err: '⚠️' };
const sleep = ms => new Promise(r => setTimeout(r, ms));

// ---------- Límite de consultas de PeLis ----------
// PeLis admite 60 títulos o episodios cada 10 minutos (contando también lo que pide
// Nuvio); al pasarse, devuelve un stream falso "Demasiadas peticiones…" y bloquea un rato.
// La app lleva la cuenta en el móvil: Biblioteca (en segundo plano) usa como mucho 25 y
// la ficha hasta 45, para dejar margen a Nuvio.
const AV_WINDOW = 10 * 60e3;
const AV_LIMIT = { bg: 25, fg: 45 };
const avLimited = a => a.kind === 'pelis';
const avLogOf = a => ((store.get('avLog') || {})[a.name] || []).filter(t => Date.now() - t < AV_WINDOW);
const avBlockOf = a => (store.get('avBlock') || {})[a.name] || 0;
function avNoteAsk(a) {
  if (!avLimited(a)) return;
  const l = store.get('avLog') || {};
  l[a.name] = [...avLogOf(a), Date.now()];
  store.set('avLog', l);
}
function avCanAsk(a, bg) {
  if (!avLimited(a)) return true;
  if (avBlockOf(a) > Date.now()) return false;
  return avLogOf(a).length < (bg ? AV_LIMIT.bg : AV_LIMIT.fg);
}
// Minutos hasta que vuelva a poder preguntarse.
function avWaitMin(a) {
  const until = Math.max(avBlockOf(a), avLogOf(a).length ? avLogOf(a)[0] + AV_WINDOW : 0);
  return Math.max(1, Math.ceil((until - Date.now()) / 60e3));
}
const AV_RATE_RE = /demasiadas peticiones|too many requests|rate.?limit/i;

// ---------- Addons del perfil que dan streams ----------
let avAddonsCache = { profile: null, list: null };
async function avAddons() {
  const profile = activeProfile();
  if (avAddonsCache.profile === profile && avAddonsCache.list) return avAddonsCache.list;
  const prof = (store.get('profiles') || []).find(p => p.index === profile);
  const addonProfile = prof?.usesPrimaryAddons ? PRIMARY_PROFILE : profile;
  const addons = (await table(`addons?select=url,name,enabled,sort_order&profile_id=eq.${addonProfile}&order=sort_order`)).filter(a => a.enabled !== false);
  const list = [];
  await Promise.all(addons.map(async (a, order) => {
    const base = addonBase(a.url);
    const m = await manifestOf(base).catch(() => null);
    if (!m) return;
    const res = (m.resources || []).map(r => (typeof r === 'string' ? { name: r } : r));
    const st = res.find(r => r.name === 'stream');
    if (!st) return;
    const name = a.name || m.name || base;
    const kind = /pelis/i.test(base + name) ? 'pelis' : /peerflix/i.test(base + name) ? 'peerflix' : 'otro';
    list.push({ base, name, kind, types: st.types || m.types || [], order });
  }));
  list.sort((a, b) => a.order - b.order);
  avAddonsCache = { profile, list };
  return list;
}

// ---------- Reglas de cada addon ----------
// PeLis: "AD ⚡" cacheado, "AD ⏳" no; todo en castellano; "👤 N fuentes" solo en los no cacheados.
// Peerflix AD: "[AD+]" cacheado, lo demás no; castellano = 🇪🇸; "👤 N" fuentes.
function avClassify(s, addon) {
  const text = [s.name, s.title, s.description].filter(Boolean).join('\n');
  let cached, es;
  if (addon.kind === 'pelis') { cached = /AD\s*⚡/u.test(text); es = true; }
  else if (addon.kind === 'peerflix') { cached = /\[AD\+\]/.test(text); es = /🇪🇸/u.test(text); }
  else {
    cached = /\[AD\+\]|⚡/u.test(text);
    es = /🇪🇸|castellano/iu.test(text) || (/español|spanish/i.test(text) && !/latino|🇲🇽/iu.test(text));
  }
  const seeds = text.match(/👤\s*(\d+)/u);
  const q = text.match(/\b(2160p|4K|1080p|720p|576p|480p|SD)\b/i);
  const size = text.match(/(\d+(?:[.,]\d+)?\s*[GMT]i?B)\b/i);
  return {
    addon: addon.name, cached, es, url: s.url || null, infoHash: s.infoHash || null,
    seeds: seeds ? Number(seeds[1]) : null,
    q: q ? (q[1].toUpperCase() === '4K' ? '2160p' : q[1].replace(/^sd$/i, 'SD')) : '',
    size: size ? size[1].replace(/\s+/, ' ') : '',
    line: String(s.title || s.description || '').split('\n')[0].slice(0, 90),
  };
}
// Mejor candidato para cachear: más fuentes y, a igualdad, 1080p antes que 720p o 4K.
const AV_QRANK = { '1080p': 0, '720p': 1, '2160p': 2, '576p': 3, '480p': 4, SD: 5, '': 6 };
const avByBest = (a, b) => (b.seeds ?? -1) - (a.seeds ?? -1) || (AV_QRANK[a.q] ?? 6) - (AV_QRANK[b.q] ?? 6);

// ---------- Consultar los streams de un título ----------
// skipped: addons sin consultar (límite de PeLis); el resultado queda incompleto y no se guarda.
async function avFetchStreams(type, sid, { bg = false } = {}) {
  const addons = (await avAddons()).filter(a => !a.types.length || a.types.includes(type));
  if (!addons.length) throw new Error('Ninguno de tus addons da streams.');
  let errors = 0;
  const skipped = [];
  const all = await Promise.all(addons.map(async a => {
    if (!avCanAsk(a, bg)) { skipped.push(a); return []; }
    avNoteAsk(a);
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), 20000);
    try {
      const r = await fetch(`${a.base}/stream/${type}/${encodeURIComponent(sid)}.json`, { signal: ctl.signal });
      if (r.status === 429) throw Object.assign(new Error('429'), { rate: true });
      if (!r.ok) throw new Error(r.status);
      const j = await r.json();
      const raw = j.streams || [];
      const rate = raw.find(s => AV_RATE_RE.test([s.name, s.title, s.description].join(' ')));
      if (rate) throw Object.assign(new Error('rate'), { rate: true, text: [s => s.title, s => s.description].map(f => f(rate)).join(' ') });
      return raw.map(s => avClassify(s, a));
    } catch (e) {
      if (e.rate) {
        // Bloqueado por PeLis: no se le vuelve a preguntar hasta que pase el tiempo que diga (10 min si no lo dice).
        const min = Number((String(e.text || '').match(/bloquead\w*\D{0,25}(\d+)\s*min/i) || [])[1]) || 10;
        const b = store.get('avBlock') || {}; b[a.name] = Date.now() + min * 60e3; store.set('avBlock', b);
        skipped.push(a);
      } else errors++;
      return [];
    } finally { clearTimeout(t); }
  }));
  const streams = all.flat();
  if (skipped.length === addons.length) throw Object.assign(new Error(avLimitText(skipped)), { limit: true });
  if (errors + skipped.length === addons.length) throw new Error('Tus addons no han respondido.');
  return { streams, skipped };
}
const avLimitText = skipped => skipped.map(a => `${a.name} en pausa: su límite es de 60 consultas cada 10 minutos (cuentan también las de Nuvio). Vuelve a comprobar en ${avWaitMin(a)} min.`).join(' ');
function avSummarize(streams) {
  const es = streams.filter(s => s.es);
  const c = es.filter(s => s.cached).length;
  return { st: c ? 'ok' : es.length ? 'wait' : 'none', n: es.length, c, o: streams.length - es.length, oc: streams.filter(s => !s.es && s.cached).length, t: Date.now() };
}
const AV_KEY = 'adAvail2'; // (la 1 guardó como "sin cachear" los avisos de límite de PeLis)
const avStore = () => store.get(AV_KEY) || {};
function avFresh(sum) {
  if (!sum) return false;
  if (sum.aired != null) return Date.now() - sum.t < AV_SEASON_TTL; // resumen de una temporada
  const steps = AV_NEXT[sum.st] || [2];
  return Date.now() - sum.t < steps[Math.min(sum.k || 0, steps.length - 1)] * 3600e3;
}
// k: cuántas veces seguidas ha salido lo mismo (alarga la espera). tm: ID de TMDB (para "Últimas añadidas").
function avSave(key, sum, extra = {}) {
  const c = avStore(); const prev = c[key];
  delete c[key];
  c[key] = { ...sum, k: prev && prev.st === sum.st ? (prev.k || 0) + 1 : 0, tm: extra.tm ?? prev?.tm };
  store.set(AV_KEY, c); saveStoreSoon(AV_KEY, 6000);
}
function avSetTm(key, tm) { const c = avStore(); if (c[key] && tm && c[key].tm !== tm) { c[key].tm = tm; store.set(AV_KEY, c); } }
// Cacheado sin preguntar: al terminar en AllDebrid lo que se lanzó con "Cachear".
function avMarkOk(key) {
  const c = avStore();
  c[key] = { ...(c[key] || { n: 1, o: 0, oc: 0 }), st: 'ok', c: Math.max(1, c[key]?.c || 0), t: Date.now(), k: 0 };
  store.set(AV_KEY, c); avMemo.delete(key);
}
// Se llama desde el historial de Debrid cuando un magnet pasa a listo.
function avOnMagnetReady(e) {
  if (!e.av) return;
  if (e.av[0]) avMarkOk(e.av[0]);
  if (e.av[1]) avForget(e.av[1]);
}
function avLinkMagnet(id, key, seriesKey) {
  if (!id) return;
  const h = adHist(); const e = h[String(id)];
  if (!e) return;
  e.av = [key, seriesKey || null];
  store.set('debridHist', h);
}
// Lo que PeLis ha añadido hace poco: vuelve a mirarse lo que no estaba (cada 2 h como mucho).
let avAddedMemo = { t: 0, ids: null };
async function pelisAdded() {
  if (avAddedMemo.ids && Date.now() - avAddedMemo.t < 30 * 60e3) return avAddedMemo.ids;
  const base = await pelisBase();
  if (!base) return new Set();
  const ids = new Set();
  for (const [t, id] of [['movie', 'added-movies'], ['series', 'added-series']]) {
    try { for (const m of (await (await fetch(`${base}/catalog/${t}/${id}.json`)).json()).metas || []) ids.add(String(m.id).replace(/^tmdb:/, '')); } catch {}
  }
  avAddedMemo = { t: Date.now(), ids };
  return ids;
}
async function avApplyAdded() {
  if (Date.now() - (store.get('avAddedAt') || 0) < 2 * 3600e3) return;
  store.set('avAddedAt', Date.now());
  const ids = await pelisAdded().catch(() => null);
  if (!ids?.size) return;
  const c = avStore(); let n = 0;
  for (const [k, v] of Object.entries(c)) {
    if (!v.tm || !ids.has(String(v.tm))) continue;
    if (k.startsWith('S|')) {
      const imdb = k.slice(2);
      v.t = 0; n++;
      for (const [k2, v2] of Object.entries(c)) if (k2.startsWith(`series|${imdb}:`) && v2.st !== 'ok') { v2.t = 0; v2.k = 0; }
    } else if (v.st !== 'ok') { v.t = 0; v.k = 0; n++; }
  }
  if (n) store.set(AV_KEY, c);
}
function avForget(key) { const c = avStore(); if (c[key]) { delete c[key]; store.set(AV_KEY, c); } }
try { if (store.get('adAvail')) store.set('adAvail', null); } catch {}

const avMemo = new Map(); // sid → { t, streams }
// Estado de un título o episodio. needStreams: también la lista (para la ficha).
// Si algún addon no se ha podido consultar (límite), el resultado es parcial: se muestra con
// un aviso pero no se guarda.
async function avGet(type, sid, { fresh = false, needStreams = false, bg = false } = {}) {
  const key = `${type}|${sid}`;
  if (!fresh) {
    const m = avMemo.get(key);
    if (m && Date.now() - m.t < AV_MEMO) return { sum: avSummarize(m.streams), streams: m.streams };
    const s = avStore()[key];
    if (!needStreams && avFresh(s)) return { sum: s };
  }
  const { streams, skipped } = await avFetchStreams(type, sid, { bg });
  const sum = avSummarize(streams);
  if (skipped.length) return { sum, streams, partial: avLimitText(skipped) };
  avMemo.set(key, { t: Date.now(), streams });
  avSave(key, sum);
  return { sum, streams };
}
// Biblioteca: espera a que haya hueco en el límite (sigue solo mientras se está en Biblioteca).
async function avWaitBudget() {
  for (;;) {
    if (activeSection !== 'biblioteca' || !adKey()) throw new Error('stop');
    const lim = (await avAddons()).filter(avLimited);
    const busy = lim.find(a => !avCanAsk(a, true));
    if (!busy) return;
    avStatus(`⏸️ ${busy.name} en pausa por su límite de consultas (60 cada 10 min, contando las de Nuvio): sigo en ${avWaitMin(busy)} min.`);
    await sleep(30000);
  }
}
// Línea de estado en Biblioteca mientras se comprueba (vacía cuando no hay nada pendiente).
function avStatus(text) {
  const $s = document.getElementById('avStatus');
  if (!$s) return;
  $s.textContent = text || '';
  $s.classList.toggle('hidden', !text);
}

// ---------- Series: qué temporada mirar ----------
let avHistCache = { profile: null, t: 0, map: null };
async function avHistoryOf(id) {
  const profile = activeProfile();
  if (avHistCache.profile !== profile || Date.now() - avHistCache.t > 10 * 60e3) {
    const groups = historyGroups(await pullHistory(profile).catch(() => []));
    avHistCache = { profile, t: Date.now(), map: new Map(groups.map(g => [g.id, g])) };
  }
  return avHistCache.map.get(id) || null;
}
const avToday = () => new Date().toISOString().slice(0, 10);
// La del siguiente episodio por ver; si no se ha empezado, la primera con episodios sin ver.
function avPickSeason(seasons, g) {
  const aired = seasons.filter(s => !s.air || s.air <= avToday());
  const list = aired.length ? aired : seasons;
  if (!list.length) return 1;
  if (!g || !g.eps.size) return list[0].n;
  if (g.lastEp) {
    const cur = seasons.find(s => s.n === g.lastEp.s);
    if (cur && g.lastEp.e < cur.count) return cur.n;
    const next = list.find(s => s.n > g.lastEp.s);
    return next ? next.n : g.lastEp.s;
  }
  for (const s of list) {
    let seen = 0;
    for (let e = 1; e <= s.count; e++) if (g.eps.has(`${s.n}x${e}`)) seen++;
    if (seen < s.count) return s.n;
  }
  return list[list.length - 1].n;
}
async function avSeriesPlan(imdb, season) {
  const ref = await refFromImdb(imdb);
  if (!ref || ref.type !== 'tv') return null;
  const d = await tmdb(`tv/${ref.id}`);
  const seasons = (d.seasons || []).filter(s => s.season_number > 0 && s.episode_count > 0)
    .map(s => ({ n: s.season_number, count: s.episode_count, air: s.air_date }));
  const g = await avHistoryOf(imdb);
  const s = season ?? avPickSeason(seasons, g);
  const sd = await tmdb(`tv/${ref.id}/season/${s}`).catch(() => ({ episodes: [] }));
  const today = avToday();
  let eps = (sd.episodes || []).filter(e => e.episode_number > 0).map(e => ({
    e: e.episode_number, name: e.name || '', aired: !!e.air_date && e.air_date <= today, seen: !!g?.eps.has(`${s}x${e.episode_number}`) }));
  if (!eps.length) { const c = seasons.find(x => x.n === s)?.count || 0; eps = Array.from({ length: c }, (_, i) => ({ e: i + 1, name: '', aired: true, seen: false })); }
  return { seasons, s, eps, picked: season == null, tm: ref.id };
}
// Comprueba los episodios emitidos de la temporada (de 3 en 3); onEp(ep, res) por cada uno.
async function avSeasonCheck(imdb, plan, { fresh = false, onEp, bg = false } = {}) {
  const todo = plan.eps.filter(x => x.aired);
  const out = { ok: 0, wait: 0, none: 0, err: 0, aired: todo.length, total: plan.eps.length, s: plan.s };
  let i = 0, partial = null;
  const worker = async () => {
    while (i < todo.length) {
      if (bg) await avWaitBudget();
      const ep = todo[i++];
      let res;
      try { res = await avGet('series', `${imdb}:${plan.s}:${ep.e}`, { fresh, bg }); } catch (e) { res = { sum: { st: 'err' }, error: e.message }; if (e.limit) partial = e.message; }
      if (res.partial) partial = res.partial;
      out[res.sum.st]++;
      onEp?.(ep, res);
    }
  };
  await Promise.all(bg ? [worker()] : [worker(), worker()]);
  out.partial = partial;
  if (!partial && out.err < out.aired) avSave(`S|${imdb}`, { st: out.ok === out.aired && out.aired ? 'ok' : out.ok || out.wait ? 'wait' : 'none', ...out, t: Date.now() }, { tm: plan.tm });
  return out;
}

// ===========================================================================
// BIBLIOTECA: estado en cada póster
// ===========================================================================
function avBadgeHtml(sum, type) {
  if (!sum || sum.st === 'err') return '';
  if (type === 'movie' || sum.aired == null) return `<span class="av av-${sum.st}">${AV_ICON[sum.st]}</span>`;
  if (sum.st === 'ok') return `<span class="av av-ok">✅ T${sum.s}</span>`;
  if (sum.st === 'none') return `<span class="av av-none">❌ T${sum.s}</span>`;
  return `<span class="av av-wait">⏳ ${sum.ok}/${sum.aired}</span>`;
}
function avPaint(cid, type, sum) {
  $view.querySelectorAll(`.poster[data-cid="${CSS.escape(cid)}"]`).forEach(p => {
    p.querySelector('.av')?.remove();
    const h = avBadgeHtml(sum, type);
    if (h) p.insertAdjacentHTML('afterbegin', h);
  });
}
const avQueue = [];
const avQueued = new Set();
let avWorkers = 0;
async function avRunQueue() {
  if (avWorkers >= 1) return;
  avWorkers++;
  try {
    while (avQueue.length) {
      const { id, type } = avQueue.shift();
      if (activeSection !== 'biblioteca' || !adKey()) { avQueue.length = 0; avQueued.clear(); break; }
      avStatus(`Comprobando si está cacheado… quedan ${avQueue.length + 1}`);
      try {
        let sum;
        if (type === 'movie') {
          await avWaitBudget();
          const r = await avGet('movie', id, { bg: true }); sum = r.partial ? null : r.sum;
          refFromImdb(id).then(ref => avSetTm(`movie|${id}`, ref?.id)).catch(() => {});
        }
        else { const plan = await avSeriesPlan(id); sum = plan ? await avSeasonCheck(id, plan, { bg: true }) : null; if (sum?.partial) sum = null; }
        if (sum) avPaint(id, type, sum.aired != null ? { ...sum, st: sum.ok === sum.aired && sum.aired ? 'ok' : sum.ok || sum.wait ? 'wait' : 'none' } : sum);
      } catch (e) { if (e.message === 'stop') { avQueue.length = 0; avQueued.clear(); break; } /* sin respuesta: se reintenta al volver */ }
      avQueued.delete(id);
    }
  } finally { avWorkers--; if (!avQueue.length) avStatus(''); }
}
let avObserver = null;
// Tras pintar la biblioteca: el estado guardado se muestra al momento; lo caducado se
// consulta cuando el póster aparece en pantalla.
function avWatchPosters() {
  avObserver?.disconnect();
  if (!adKey() || !avEnabled()) return;
  $view.insertAdjacentHTML('afterbegin', '<p class="muted av-status hidden" id="avStatus"></p>');
  avApplyAdded().catch(() => {});
  if (avWorkers) avStatus(`Comprobando si está cacheado…`);
  avObserver = new IntersectionObserver(entries => {
    for (const en of entries) {
      if (!en.isIntersecting) continue;
      avObserver.unobserve(en.target);
      const m = metasOnScreen[Number(en.target.dataset.i)];
      if (!m || !/^tt\d+$/.test(m.id) || avQueued.has(m.id)) continue;
      const type = m.type === 'movie' ? 'movie' : 'series';
      if (avFresh(avStore()[type === 'movie' ? `movie|${m.id}` : `S|${m.id}`])) continue;
      avQueued.add(m.id);
      avQueue.push({ id: m.id, type });
      avRunQueue();
    }
  }, { rootMargin: '200px' });
  $view.querySelectorAll('.poster[data-i]').forEach(p => {
    const m = metasOnScreen[Number(p.dataset.i)];
    if (!m) return;
    const type = m.type === 'movie' ? 'movie' : 'series';
    const sum = avStore()[type === 'movie' ? `movie|${m.id}` : `S|${m.id}`];
    if (sum) p.insertAdjacentHTML('afterbegin', avBadgeHtml(sum, type));
    avObserver.observe(p);
  });
}

// ===========================================================================
// FICHA: streams y "Cachear"
// ===========================================================================
// $box: contenedor en la ficha. type: 'movie' | 'series'.
async function avFillSheet($box, { imdb, type, name }) {
  if (!$box || !adKey() || !avEnabled()) return;
  $box.classList.remove('hidden');
  $box.classList.add('av-box');
  if (!imdb) {
    $box.innerHTML = `<p class="sheet-label">AllDebrid</p><p class="muted" style="margin:0">Sin ID de IMDb: tus addons no pueden buscarlo.</p>`;
    return;
  }
  $box.dataset.name = name || '';
  if (type === 'movie') return avMovieBox($box, imdb);
  return avSeriesBox($box, imdb);
}
const avHead = extra => `<p class="sheet-label av-head">AllDebrid ${extra || ''}<button class="link" data-av="re">Volver a comprobar</button></p>`;
function avSumText(sum, what) {
  if (sum.st === 'ok') return `✅ ${what} cacheada en castellano · ${sum.c} ${sum.c === 1 ? 'stream' : 'streams'}`;
  if (sum.st === 'wait') return `⏳ ${sum.n} ${sum.n === 1 ? 'stream' : 'streams'} en castellano, ninguno cacheado`;
  return '❌ Ningún stream en castellano';
}
const avOtherText = sum => (sum.o ? `<p class="muted av-note">Además, ${sum.o} en otros idiomas${sum.oc ? ` (${sum.oc} cacheados)` : ''}.</p>` : '');

// Lista de streams en castellano: los cacheados (pocos) o, si no hay, los candidatos con "Cachear".
function avStreamList(streams, ctx) {
  const es = streams.filter(s => s.es);
  const cached = es.filter(s => s.cached);
  const rest = es.filter(s => !s.cached).sort(avByBest);
  const show = cached.length ? cached.slice(0, 3) : rest.slice(0, 6);
  ctx.shown = show;
  return `<ul class="ad-plist av-list">${show.map((s, i) => `
    <li><span>${s.cached ? '⚡' : '⏳'}</span>
      <div class="grow"><div class="t">${esc([s.q, s.size].filter(Boolean).join(' · ') || s.line || 'Stream')}</div>
        <div class="muted">${esc(s.addon)}${s.seeds != null ? ` · 👤 ${s.seeds} ${s.seeds === 1 ? 'fuente' : 'fuentes'}` : ''}${s.seeds === 0 ? ' · puede no descargar' : ''}</div></div>
      ${s.cached ? '' : `<button class="btn btn-secondary btn-sm" data-cache="${i}">Cachear</button>`}</li>`).join('')}</ul>
    ${cached.length && rest.length ? `<p class="muted av-note">Y ${rest.length} sin cachear.</p>` : ''}
    <div class="av-out"></div>`;
}

// load: traer la lista de streams aunque el estado guardado siga valiendo (gasta una consulta).
async function avMovieBox($box, imdb, fresh = false, load = false) {
  const key = `movie|${imdb}`;
  const stored = avStore()[key];
  const memo = avMemo.get(key);
  let res;
  if (!fresh && !load && !(memo && Date.now() - memo.t < AV_MEMO) && avFresh(stored)) res = { sum: stored, streams: null };
  else {
    $box.innerHTML = `${avHead()}<p class="muted av-note"><span class="spinner small inline"></span> Consultando tus addons…</p>`;
    $box.querySelector('[data-av="re"]').onclick = () => avMovieBox($box, imdb, true);
    try { res = await avGet('movie', imdb, { fresh, needStreams: true }); }
    catch (e) { if ($box.isConnected) $box.querySelector('.av-note').textContent = `⚠️ ${e.message}`; return; }
    refFromImdb(imdb).then(ref => avSetTm(key, ref?.id)).catch(() => {});
  }
  if (!$box.isConnected) return;
  const ctx = {};
  // Nada en castellano: pedirlo en PeLis (o, si ya se pidió, cuándo).
  const pkey = pelisKey('movie', imdb);
  const ask = res.sum.st === 'none' && !res.partial && await pelisBase()
    ? pelisFollowLine(pkey) || '<button class="btn btn-secondary block" data-av="ask">Pedir en PeLis</button>' : '';
  if (!$box.isConnected) return;
  const list = res.streams ? avStreamList(res.streams, ctx)
    : `<p class="muted av-note">Comprobado ${esc(fmtWhen(Math.floor(res.sum.t / 1000)))}${res.sum.st === 'ok' ? ' (lo cacheado se vuelve a mirar cada 30 días)' : ''}.</p>
       ${res.sum.st !== 'none' ? `<button class="btn btn-secondary block" data-av="load">${res.sum.st === 'wait' ? 'Ver streams y cachear' : 'Ver streams'}</button>` : ''}<div class="av-out"></div>`;
  $box.innerHTML = `${avHead()}${res.partial ? `<p class="msg info ad-up">⚠️ ${esc(res.partial)}</p>` : ''}<p class="av-sum">${esc(avSumText(res.sum, 'Película'))}</p>${ask}${list}${avOtherText(res.sum)}`;
  $box.querySelector('[data-av="re"]').onclick = () => avMovieBox($box, imdb, true);
  const $load = $box.querySelector('[data-av="load"]');
  if ($load) $load.onclick = () => avMovieBox($box, imdb, false, true);
  avBindCache($box, ctx, `movie|${imdb}`);
  pelisBindFollowLine($box, () => avMovieBox($box, imdb));
  const $ask = $box.querySelector('[data-av="ask"]');
  if ($ask) $ask.onclick = () => pelisAskPanel($ask, { type: 'movie', imdb, name: $box.dataset.name || imdb, onFollow: () => avMovieBox($box, imdb) });
}

async function avSeriesBox($box, imdb, season, fresh = false) {
  $box.innerHTML = `${avHead()}<p class="muted av-note"><span class="spinner small inline"></span> Buscando la temporada…</p>`;
  let plan;
  try { plan = await avSeriesPlan(imdb, season); } catch (e) { plan = null; }
  if (!$box.isConnected) return;
  if (!plan) { $box.innerHTML = `${avHead()}<p class="muted av-note">⚠️ No encuentro las temporadas de esta serie en TMDB.</p>`; return; }
  const aired = plan.eps.filter(x => x.aired);
  $box.innerHTML = `${avHead()}
    ${plan.seasons.length > 1 ? `<div class="chips av-seasons">${plan.seasons.map(s => `<button class="chip-f ${s.n === plan.s ? 'on' : ''}" data-s="${s.n}">T${s.n}</button>`).join('')}</div>` : ''}
    <p class="av-sum" id="avSum">Temporada ${plan.s}: comprobando ${aired.length} ${aired.length === 1 ? 'episodio' : 'episodios'}…</p>
    ${plan.picked ? `<p class="muted av-note">${plan.eps.some(x => x.seen) ? 'La temporada que estás viendo.' : 'La primera temporada con episodios sin ver.'}</p>` : ''}
    <ul class="ad-plist av-eps">${plan.eps.map(x => `
      <li data-e="${x.e}" class="${x.aired ? '' : 'av-off'}"><span class="av-st">${x.aired ? '<span class="spinner small inline"></span>' : '🗓️'}</span>
        <div class="grow"><div class="t">E${pad2(x.e)}${x.name ? ` · ${esc(x.name)}` : ''}${x.seen ? ' <span class="muted">· visto</span>' : ''}</div>
          <div class="muted av-epinfo">${x.aired ? '' : 'Sin emitir'}</div><div class="av-epdetail hidden"></div></div>
        <span class="av-act"></span></li>`).join('')}</ul>
    <div class="av-ask"></div>
    <button class="btn btn-primary block hidden" id="avAll"></button>
    <div class="av-out"></div>`;
  $box.querySelector('[data-av="re"]').onclick = () => avSeriesBox($box, imdb, plan.s, true);
  $box.querySelectorAll('[data-s]').forEach(b => b.onclick = () => avSeriesBox($box, imdb, Number(b.dataset.s)));
  const results = {};
  const drawEp = (ep, res) => {
    results[ep.e] = res;
    const $li = $box.querySelector(`li[data-e="${ep.e}"]`);
    if (!$li) return;
    const s = res.sum;
    $li.querySelector('.av-st').textContent = AV_ICON[s.st];
    $li.querySelector('.av-epinfo').textContent = (s.st === 'ok' ? `Cacheado · ${s.c} en castellano` : s.st === 'wait' ? `${s.n} en castellano, sin cachear` : s.st === 'none' ? 'Sin streams en castellano' : (res.error ? 'Sin consultar (límite del addon)' : 'Sin respuesta')) + (res.partial && s.st !== 'ok' ? ' · sin PeLis (límite)' : '');
    $li.querySelector('.av-act').innerHTML = s.st === 'wait' ? '<button class="btn btn-secondary btn-sm" data-epc="1">Cachear</button>' : '';
  };
  const out = await avSeasonCheck(imdb, plan, { fresh, onEp: drawEp });
  if (!$box.isConnected) return;
  if (out.partial) avOut($box, `⚠️ ${out.partial}`, 'info');
  document.getElementById('avSum').textContent = out.aired ? `Temporada ${plan.s}: ${out.ok}/${out.aired} cacheados${out.aired < out.total ? ` (${out.total - out.aired} sin emitir)` : ''}` : `Temporada ${plan.s}: aún sin emitir`;
  // Episodios sin nada en castellano: pedirlos en PeLis.
  const noneEps = plan.eps.filter(x => results[x.e]?.sum.st === 'none');
  if (noneEps.length && !out.partial && await pelisBase() && $box.isConnected) {
    const pkey = pelisKey('series', imdb, plan.s);
    const what = noneEps.length === out.aired ? `Temporada ${plan.s} completa` : `Temporada ${plan.s}: ${noneEps.map(x => `E${pad2(x.e)}`).join(', ')}`;
    const $ask = $box.querySelector('.av-ask');
    $ask.innerHTML = pelisFollowLine(pkey) || `<button class="btn btn-secondary block" data-av="ask">Pedir en PeLis (${noneEps.length === out.aired ? `T${plan.s} completa` : `${noneEps.length} ${noneEps.length === 1 ? 'episodio' : 'episodios'}`})</button>`;
    const redraw = () => avSeriesBox($box, imdb, plan.s);
    pelisBindFollowLine($ask, redraw);
    const b = $ask.querySelector('[data-av="ask"]');
    if (b) b.onclick = () => pelisAskPanel(b, { type: 'series', imdb, s: plan.s, ep: noneEps[0].e, what, name: $box.dataset.name || imdb, onFollow: redraw });
  }
  const missing = plan.eps.filter(x => results[x.e]?.sum.st === 'wait');
  const $all = document.getElementById('avAll');
  if (missing.length > 1) { $all.textContent = `Cachear los que faltan (${missing.length})`; $all.classList.remove('hidden'); }
  $all.onclick = () => avCacheSeason($box, imdb, plan, missing, () => avSeriesBox($box, imdb, plan.s));

  // Tocar un episodio: sus streams en castellano. "Cachear" del episodio: el mejor candidato.
  $box.querySelector('.av-eps').onclick = async ev => {
    const $li = ev.target.closest('li[data-e]');
    if (!$li || ev.target.closest('.av-epdetail')) return;
    const e = Number($li.dataset.e);
    const ep = plan.eps.find(x => x.e === e);
    if (!ep?.aired) return;
    const sid = `${imdb}:${plan.s}:${e}`;
    if (ev.target.closest('[data-epc]')) {
      const btn = ev.target.closest('[data-epc]');
      btn.disabled = true;
      try {
        const { streams } = await avGet('series', sid, { needStreams: true });
        const best = streams.filter(s => s.es && !s.cached).sort(avByBest)[0];
        if (!best) throw new Error('No hay ningún stream en castellano que cachear.');
        avCacheWithConfirm($li.querySelector('.av-act'), best, `series|${sid}`, `E${pad2(e)}`, () => { btn.disabled = false; }, imdb);
      } catch (err) { avOut($box, err.message, 'err'); btn.disabled = false; }
      return;
    }
    const $d = $li.querySelector('.av-epdetail');
    if (!$d.classList.contains('hidden')) { $d.classList.add('hidden'); $d.innerHTML = ''; return; }
    $d.classList.remove('hidden');
    $d.innerHTML = '<span class="spinner small inline"></span>';
    try {
      const { streams } = await avGet('series', sid, { needStreams: true });
      const ctx = {};
      $d.innerHTML = streams.some(s => s.es) ? avStreamList(streams, ctx) : '<p class="muted av-note">Nada en castellano.</p>';
      avBindCache($d, ctx, `series|${sid}`, imdb);
    } catch (err) { $d.innerHTML = `<p class="muted av-note">⚠️ ${esc(err.message)}</p>`; }
  };
}

function avOut($box, text, kind = 'info') {
  const $o = $box.querySelector('.av-out');
  if ($o) { $o.innerHTML = `<p class="msg ${kind} ad-up">${esc(text)}</p>`; $o.scrollIntoView({ behavior: 'smooth', block: 'nearest' }); }
}
function avBindCache($box, ctx, key, seriesId) {
  $box.querySelectorAll('[data-cache]').forEach(b => b.onclick = ev => {
    ev.stopPropagation();
    const s = ctx.shown[Number(b.dataset.cache)];
    b.disabled = true;
    avCacheWithConfirm(b.parentElement, s, key, null, () => { b.disabled = false; }, seriesId);
  });
}

// Con 0 fuentes se pide confirmación (atrás la cierra).
function avCacheWithConfirm($at, s, key, label, reenable, seriesId) {
  const $box = $at.closest('.av-box');
  const go = async () => {
    avOut($box, `${label ? `${label}: ` : ''}Enviando a AllDebrid…`);
    try {
      const r = await avCache(s);
      // Ya cacheado: se apunta. Si no, se apunta cuando termine el magnet (sin volver a preguntar al addon).
      if (r.ready) { avMarkOk(key); if (seriesId) avForget(`S|${seriesId}`); }
      else avLinkMagnet(r.id, key, seriesId ? `S|${seriesId}` : null);
      avOut($box, r.ready ? `✅ ${label ? `${label}: ` : ''}ya estaba cacheado${r.name ? `: ${r.name}` : ''}.`
        : r.name ? `⏳ ${label ? `${label}: ` : ''}cacheando en AllDebrid: ${r.name}. Te avisaré cuando termine.`
          : `${label ? `${label}: ` : ''}enviado al addon. Si en un rato no aparece en Debrid, prueba con otro stream.`, r.ready || r.name ? 'ok' : 'info');
    } catch (e) { avOut($box, e.message, 'err'); reenable?.(); }
  };
  if (s.seeds !== 0) return go();
  const $c = document.createElement('div');
  $c.className = 'confirm';
  $c.innerHTML = `<p style="margin:0 0 10px">Este torrent tiene <b>0 fuentes</b>: lo más probable es que AllDebrid no consiga descargarlo y lo abandone a los 30 minutos. ¿Cachearlo igualmente?</p>
    <div class="btn-row"><button class="btn btn-secondary" data-c="no">No</button><button class="btn btn-primary" data-c="yes">Sí, cachear</button></div>`;
  ($at.closest('li') || $at).after($c);
  let yes = false;
  pushLayer(() => { $c.remove(); if (!yes) reenable?.(); });
  $c.querySelector('[data-c="no"]').onclick = backLayer;
  $c.querySelector('[data-c="yes"]').onclick = () => { yes = true; backLayer(); go(); };
}

// Envía un stream a AllDebrid. Con hash: se sube el magnet. Si no: se llama a la dirección
// del addon (lo mismo que hace Nuvio al pulsarlo), y se mira qué magnet ha aparecido.
async function avCache(s) {
  if (!adKey()) throw new Error('Conecta antes AllDebrid.');
  const before = await adFetchMagnets();
  if (before.filter(adActive).length >= AD_MAX_ACTIVE) throw new Error(AD_ERRORS.MAGNET_TOO_MANY_ACTIVE);
  if (s.infoHash) {
    const d = await adApi('/v4/magnet/upload', { magnets: [`magnet:?xt=urn:btih:${s.infoHash}`] });
    const x = (d.magnets || [])[0] || {};
    if (x.error) throw new AdError(x.error.code, AD_ERRORS[x.error.code] || x.error.message);
    adTrackUploaded([x]);
    drawTabs();
    return { ready: !!x.ready, name: x.name, id: x.id };
  }
  if (!s.url) throw new Error('Este stream no trae ninguna forma de cachearlo.');
  const ids = new Set(before.map(m => String(m.id)));
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), 25000);
  // Al responder, el addon ya ha mandado el torrent a AllDebrid; si redirige al vídeo, se corta
  // en cuanto llega la respuesta (no se descarga nada).
  try { await fetch(s.url, { mode: 'no-cors', signal: ctl.signal, cache: 'no-store' }); } catch {}
  clearTimeout(t); ctl.abort();
  for (let i = 0; i < 4; i++) {
    await sleep(i ? 3000 : 1500);
    const list = await adFetchMagnets().catch(() => null);
    if (!list) continue;
    const nw = list.filter(m => !ids.has(String(m.id))).sort((a, b) => (b.uploadDate || 0) - (a.uploadDate || 0))[0];
    if (nw) {
      const fresh = adUpdateHist(list);
      if (fresh.length) adNotify(adPending(), true);
      drawTabs();
      return { ready: adReady(nw), name: nw.filename, id: nw.id };
    }
  }
  return {};
}

// "Cachear los que faltan": el mejor stream de cada episodio, sin pasar del límite de activos
// y saltando los de 0 fuentes (se cuentan en el aviso).
async function avCacheSeason($box, imdb, plan, missing, redraw) {
  const $all = document.getElementById('avAll');
  $all.disabled = true;
  avOut($box, 'Preparando…');
  let list;
  try { list = await adFetchMagnets(); } catch (e) { avOut($box, e.message, 'err'); $all.disabled = false; return; }
  const free = AD_MAX_ACTIVE - list.filter(adActive).length;
  const picks = [], dead = [];
  for (const ep of missing) {
    const sid = `${imdb}:${plan.s}:${ep.e}`;
    const r = await avGet('series', sid, { needStreams: true }).catch(() => null);
    const best = r?.streams.filter(s => s.es && !s.cached).sort(avByBest)[0];
    if (!best) continue;
    if (best.seeds === 0) dead.push(ep.e); else picks.push({ ep, sid, best });
  }
  const send = picks.slice(0, Math.max(0, free));
  if (!send.length) {
    avOut($box, free <= 0 ? AD_ERRORS.MAGNET_TOO_MANY_ACTIVE : `Ninguno se puede cachear: ${dead.length ? `${dead.length} con 0 fuentes.` : 'no hay streams.'}`, 'err');
    $all.disabled = false; return;
  }
  const $c = document.createElement('div');
  $c.className = 'confirm';
  $c.innerHTML = `<p style="margin:0 0 10px">Se enviarán a AllDebrid <b>${send.length}</b> ${send.length === 1 ? 'episodio' : 'episodios'} (${send.map(p => `E${pad2(p.ep.e)}`).join(', ')}).`
    + `${dead.length ? ` Se saltan ${dead.length} con 0 fuentes (${dead.map(e => `E${pad2(e)}`).join(', ')}): puedes intentarlos uno a uno.` : ''}`
    + `${picks.length > send.length ? ` ${picks.length - send.length} se quedan fuera por el límite de ${AD_MAX_ACTIVE} activos.` : ''}</p>
    <div class="btn-row"><button class="btn btn-secondary" data-c="no">No</button><button class="btn btn-primary" data-c="yes">Sí, cachear</button></div>`;
  $all.after($c);
  avOut($box, '');
  pushLayer(() => { $c.remove(); $all.disabled = false; });
  $c.querySelector('[data-c="no"]').onclick = backLayer;
  $c.querySelector('[data-c="yes"]').onclick = async () => {
    $c.querySelectorAll('button').forEach(b => { b.disabled = true; });
    let ok = 0, fail = 0;
    for (const p of send) {
      avOut($box, `Enviando E${pad2(p.ep.e)} (${ok + fail + 1}/${send.length})…`);
      try {
        const r = await avCache(p.best); ok++;
        if (r.ready) avMarkOk(`series|${p.sid}`); else avLinkMagnet(r.id, `series|${p.sid}`, `S|${imdb}`);
      } catch { fail++; }
    }
    avForget(`S|${imdb}`);
    backLayer();
    setTimeout(() => {
      if (!$box.isConnected) return;
      redraw();
      setTimeout(() => avOut($box, `Enviados ${ok} de ${send.length}${fail ? ` (${fail} con error)` : ''}. Te avisaré cuando terminen.`, fail ? 'info' : 'ok'), 50);
    }, 100);
  };
}

// ===========================================================================
// PESTAÑA DEBRID: buscar por título
// ===========================================================================
function avSearchCard() {
  if (!avEnabled()) return '';
  return `<button class="btn btn-soft block" id="avSearch"><svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="M20 20l-4-4"/></svg>¿Está cacheado? Buscar por título</button>`;
}
// Capa sobre Debrid: atrás vuelve a la lista de magnets.
function viewAvSearch(q = '') {
  pushLayer(() => viewDebrid());
  clearTimeout(adPollTimer);
  render(`
    <button class="btn btn-secondary btn-sm back" id="back">‹ Debrid</button>
    <div class="card">
      <input id="q" placeholder="Título de la película o serie" value="${esc(q)}" autocomplete="off">
      <p class="muted" style="margin:8px 0 0">Elige un título para ver qué encuentran tus addons y si está cacheado.</p>
      <ul class="results" id="res"></ul>
    </div>`);
  document.getElementById('back').onclick = backLayer;
  const $q = document.getElementById('q'), $res = document.getElementById('res');
  let timer, seq = 0;
  const search = async () => {
    const text = $q.value.trim();
    if (text.length < 2) { $res.innerHTML = ''; return; }
    const my = ++seq;
    try {
      const j = await tmdb('search/multi', { query: text, include_adult: 'false' });
      if (my !== seq) return;
      const items = (j.results || []).filter(r => r.media_type === 'movie' || r.media_type === 'tv').slice(0, 15);
      $res.innerHTML = items.length ? items.map(r => `
        <li data-type="${r.media_type}" data-id="${r.id}">
          <img loading="lazy" src="${r.poster_path ? IMG + 'w92' + r.poster_path : BLANK}" alt="">
          <div><div class="t">${esc(r.title || r.name)}</div>
          <div class="muted">${esc(((r.release_date || r.first_air_date || '').slice(0, 4)) || 's/f')} · ${typeLabel(r.media_type)}</div></div>
        </li>`).join('') : '<li class="muted">Sin resultados</li>';
    } catch (e) { showMsg(e.message); }
  };
  $q.oninput = () => { clearTimeout(timer); timer = setTimeout(search, 300); };
  $res.onclick = ev => {
    const li = ev.target.closest('li[data-id]');
    if (li) openItemSheet({ id: `tmdb:${li.dataset.id}`, type: li.dataset.type === 'movie' ? 'movie' : 'series', name: '' }, 'catalog');
  };
  $q.focus();
  if (q) search();
}
