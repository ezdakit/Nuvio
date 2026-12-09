'use strict';

// ---------------------------------------------------------------------------
// MiNuvio · PeLis: pedir, seguir lo pedido y aportar.
//
// La web de PeLis (solicitar, subir, mis envíos) no deja que otras webs lean sus
// páginas ni envíen sus formularios, y pide la verificación de Cloudflare: lo
// último lo hace siempre la persona. MiNuvio prepara los datos, copia lo
// necesario y abre la página de PeLis.
//
// · Pedir en PeLis: en la ficha, cuando no hay nada en castellano (❌).
// · Seguir lo pedido (store 'pelisFollow'): al abrir la app (cada 2 h como mucho)
//   mira los catálogos "Últimas añadidas" de PeLis y comprueba los streams de lo
//   seguido; cuando aparece, avisa como un cacheo terminado (pendiente de "Visto").
// · Aportar a PeLis: desde un magnet listo en Debrid, con el magnet, la ficha de
//   TMDB, la calidad y el audio deducidos del nombre del archivo.
// ---------------------------------------------------------------------------

// Dirección del addon PeLis del perfil (lleva el código de usuario; solo en el móvil).
async function pelisBase() {
  const a = (await avAddons().catch(() => [])).find(x => x.kind === 'pelis');
  return a ? a.base : null;
}
const tmdbUrl = (type, id) => `https://www.themoviedb.org/${type === 'movie' ? 'movie' : 'tv'}/${id}`;
async function copyText(t) { try { await navigator.clipboard.writeText(t); return true; } catch { return false; } }

// ---------- Seguir lo pedido ----------
// pelisFollow: { key: { key, imdb, tmdb, type, s, what, name, since, checked } }
const pelisFollows = () => store.get('pelisFollow') || {};
const pelisKey = (type, imdb, s) => `${type}|${imdb}|${s || ''}`;
function pelisFollow(f) {
  const all = pelisFollows();
  all[f.key] = { ...f, since: Date.now(), checked: 0 };
  store.set('pelisFollow', all);
}
function pelisUnfollow(key) { const all = pelisFollows(); delete all[key]; store.set('pelisFollow', all); }

let pelisChecking = false;
async function pelisCheckFollowed({ force = false } = {}) {
  const list = Object.values(pelisFollows());
  if (!list.length || pelisChecking || !adKey()) return;
  if (!force && Date.now() - (store.get('pelisLastCheck') || 0) < 2 * 3600e3) return;
  pelisChecking = true;
  store.set('pelisLastCheck', Date.now());
  try {
    const base = await pelisBase();
    if (!base) return;
    // Lo recién añadido a PeLis (IDs de TMDB): si aparece algo seguido, se comprueba ya.
    const added = new Set();
    for (const [t, id] of [['movie', 'added-movies'], ['series', 'added-series']]) {
      if (!list.some(f => (f.type === 'movie') === (t === 'movie'))) continue;
      try {
        const j = await (await fetch(`${base}/catalog/${t}/${id}.json`)).json();
        for (const m of j.metas || []) added.add(String(m.id).replace(/^tmdb:/, ''));
      } catch {}
    }
    const found = [];
    for (const f of list) {
      // Lo que está en "añadidas", o cada 12 h aunque no esté (puede haber entrado antes).
      if (!added.has(String(f.tmdb)) && Date.now() - (f.checked || 0) < 12 * 3600e3) continue;
      const sid = f.type === 'movie' ? f.imdb : `${f.imdb}:${f.s}:${f.ep || 1}`;
      let r;
      try { r = await avGet(f.type === 'movie' ? 'movie' : 'series', sid, { fresh: true, bg: true }); } catch { continue; }
      if (r.partial) continue; // PeLis en pausa: se mira la próxima vez
      const all = pelisFollows();
      if (all[f.key]) { all[f.key].checked = Date.now(); store.set('pelisFollow', all); }
      if (r.sum.st !== 'none') found.push({ f, st: r.sum.st });
    }
    if (found.length) {
      const h = adHist();
      for (const { f, st } of found) {
        const id = `pelis:${f.key}`;
        h[id] = { id, kind: 'pelis', n: `${f.name}${f.s ? ` (T${f.s})` : ''}`, st: 'ready', at: Math.floor(Date.now() / 1000), ack: false,
          msg: st === 'ok' ? 'Ya está en PeLis, y cacheado' : 'Ya está en PeLis (sin cachear)' };
        pelisUnfollow(f.key);
      }
      store.set('debridHist', h);
      drawTabs();
      adDrawPending();
      adNotify(adPending(), true);
      if (activeSection === 'debrid') pelisDrawFollows();
    }
  } finally { pelisChecking = false; }
}

// Tarjeta de la pestaña Debrid con lo pedido que se sigue.
function pelisDrawFollows() {
  const $f = document.getElementById('pelisFollows');
  if (!$f) return;
  const list = Object.values(pelisFollows()).sort((a, b) => b.since - a.since);
  $f.innerHTML = list.length ? `
    <div class="card">
      <h3 class="row-title">Pedido a PeLis <span class="muted">· ${list.length}</span></h3>
      <p class="muted" style="margin:0 0 6px">Te avisaré cuando aparezca. Se comprueba al abrir la app (cada 2 h como mucho).</p>
      <ul class="ad-plist">${list.map(f => `
        <li><span>📮</span><div class="grow"><div class="t">${esc(f.name)}</div><div class="muted">${esc(f.what)} · desde ${esc(fmtWhen(Math.floor(f.since / 1000)))}</div></div>
          <button class="btn btn-secondary btn-sm" data-unf="${esc(f.key)}">Dejar de seguir</button></li>`).join('')}</ul>
      <button class="btn btn-secondary block" id="pelisNow">Comprobar ahora</button>
    </div>` : '';
  $f.querySelectorAll('[data-unf]').forEach(b => b.onclick = () => { pelisUnfollow(b.dataset.unf); pelisDrawFollows(); });
  const now = document.getElementById('pelisNow');
  if (now) now.onclick = async () => {
    now.disabled = true; now.textContent = 'Comprobando…';
    await pelisCheckFollowed({ force: true });
    if (document.getElementById('pelisNow')) { pelisDrawFollows(); showMsg(Object.keys(pelisFollows()).length ? 'Todavía no ha aparecido.' : '', 'info'); }
  };
}

// ---------- Pedir en PeLis (desde la ficha) ----------
// f: { type, imdb, s, ep, what, name }. $at: dónde se abre el panel.
async function pelisAskPanel($at, f) {
  const base = await pelisBase();
  if (!base) return showMsg('No tienes el addon PeLis en este perfil.');
  const ref = await refFromImdb(f.imdb).catch(() => null);
  if (!ref) return showMsg('No encuentro el título en TMDB.');
  const link = tmdbUrl(f.type, ref.id);
  const key = pelisKey(f.type, f.imdb, f.s);
  const $p = document.createElement('div');
  $p.className = 'pelis-panel';
  $p.innerHTML = `
    <p class="t" style="margin:0 0 6px"><b>Pedir en PeLis</b></p>
    <ul class="pelis-fields">
      <li><span class="muted">Tipo</span><b>${f.type === 'movie' ? 'Película' : 'Serie'}</b></li>
      <li><span class="muted">TMDB</span><b>${esc(link.replace('https://www.', ''))}</b></li>
      ${f.type === 'movie' ? '' : `<li><span class="muted">Qué pedir</span><b>${esc(f.what)}</b></li>`}
      <li><span class="muted">Idioma</span><b>Castellano</b></li>
    </ul>
    <p class="muted" style="margin:8px 0">Se copia el enlace de TMDB y se abre PeLis: pégalo, completa lo demás, pasa la verificación y pulsa <b>Enviar solicitud</b>. Si ya lo había pedido alguien, tu solicitud suma un voto.</p>
    <button class="btn btn-primary block" data-p="go">Copiar enlace y abrir PeLis</button>
    <button class="btn btn-secondary block" data-p="no">Cancelar</button>`;
  $at.after($p);
  pushLayer(() => $p.remove());
  $p.querySelector('[data-p="no"]').onclick = backLayer;
  $p.querySelector('[data-p="go"]').onclick = async () => {
    await copyText(link);
    pelisFollow({ key, imdb: f.imdb, tmdb: ref.id, type: f.type, s: f.s || null, ep: f.ep || null, what: f.type === 'movie' ? 'Película' : f.what, name: f.name });
    window.open(`${base}/request`, '_blank', 'noopener');
    backLayer();
    f.onFollow?.();
  };
}
// Línea "Pedido a PeLis" en la ficha (con "Dejar de seguir").
function pelisFollowLine(key, redraw) {
  const f = pelisFollows()[key];
  if (!f) return '';
  return `<p class="muted av-note">📮 Pedido a PeLis el ${esc(fmtWhen(Math.floor(f.since / 1000)))}: te avisaré cuando aparezca. <button class="link" data-unfollow="${esc(key)}">Dejar de seguir</button></p>`;
}
function pelisBindFollowLine($box, redraw) {
  $box.querySelectorAll('[data-unfollow]').forEach(b => b.onclick = () => { pelisUnfollow(b.dataset.unfollow); redraw(); });
}

// ---------- Aportar a PeLis (desde un magnet listo) ----------
// Lo que se puede deducir del nombre del archivo.
function pelisParseName(fn) {
  const s = String(fn || '').replace(/\.(mkv|mp4|avi|m2ts|ts|iso)$/i, '');
  const se = s.match(/\bS(\d{1,2})[ ._-]?E(\d{1,3})\b/i) || s.match(/\b(\d{1,2})x(\d{2})\b/);
  const sOnly = se ? null : (s.match(/\bS(\d{1,2})\b/i) || s.match(/temporada[ ._-]*(\d{1,2})/i) || s.match(/season[ ._-]*(\d{1,2})/i));
  const year = (s.match(/(?:^|[ ._(\[])(19[2-9]\d|20[0-4]\d)(?=$|[ ._)\]])/) || [])[1] || '';
  let quality = '';
  if (/2160p|\b4k\b|uhd/i.test(s)) quality = /hdr|dolby.?vision|\bdv\b/i.test(s) ? '4K HDR' : '4K';
  else if (/1080p/i.test(s)) quality = '1080p';
  else if (/720p/i.test(s)) quality = '720p';
  else if (/480p|576p|dvdrip|\bsd\b/i.test(s)) quality = 'SD';
  // "DUAL" en las releases en español suele ser castellano + inglés.
  const es = /castellano|spanish|espa[ñn]ol|\besp\b|\bspa\b|\bcast\b|\bdual\b/i.test(s);
  const en = /english|ingl[eé]s|\beng\b|\bdual\b|vose/i.test(s);
  const latino = /latino|\blat\b/i.test(s);
  const audio = latino && !/castellano/i.test(s) ? 'latino' : es && en ? 'spa-eng' : es ? 'spa' : en ? 'eng' : '';
  // Título: lo que va antes del año, la temporada, la calidad o las etiquetas.
  const cut = [se?.index, sOnly?.index, year ? s.search(new RegExp(`[ ._(\\[]${year}`)) : -1,
    s.search(/\b(2160p|1080p|720p|480p|4k|uhd|web.?dl|webrip|bluray|bdrip|hdtv|x26[45]|hevc|castellano|spanish|dual|multi|proper|repack)\b/i)]
    .filter(i => i != null && i > 0);
  let title = cut.length ? s.slice(0, Math.min(...cut)) : s;
  title = title.replace(/^\s*[\[(][^\])]*[\])]\s*/, '').replace(/[._]+/g, ' ').replace(/\s+-\s*$/, '').replace(/\s+/g, ' ').trim();
  return {
    title, year, quality, audio,
    type: se || sOnly ? 'series' : 'movie',
    season: se ? Number(se[1]) : sOnly ? Number(sOnly[1]) : null,
    episode: se ? Number(se[2]) : null,
    pack: !!sOnly,
  };
}
const PELIS_AUDIO = { spa: 'Castellano', 'spa-eng': 'Castellano e inglés', eng: 'Inglés (VOSE)' };

// Capa sobre Debrid: datos para el formulario de "Subir" de PeLis.
async function viewPelisContribute(m) {
  pushLayer(() => viewDebrid());
  clearTimeout(adPollTimer);
  const g = pelisParseName(m.filename);
  const magnet = m.hash ? `magnet:?xt=urn:btih:${m.hash}&dn=${encodeURIComponent(m.filename || '')}` : '';
  let pick = null; // { type, id, name, year }
  render(`
    <button class="btn btn-secondary btn-sm back" id="back">‹ Debrid</button>
    <div class="card">
      <h2 class="title" style="margin-bottom:4px">Aportar a PeLis</h2>
      <p class="muted" style="margin:0;word-break:break-word">${esc(m.filename || '')}</p>
    </div>
    <div class="card">
      <h3 class="row-title">1. ¿Qué es?</h3>
      <input id="pq" value="${esc(g.title)}" placeholder="Título" autocomplete="off">
      <ul class="results" id="pres"><div class="spinner small"></div></ul>
    </div>
    <div class="card" id="pdata"></div>
    <p class="muted">PeLis revisa cada aporte antes de publicarlo.</p>`);
  document.getElementById('back').onclick = backLayer;
  const $q = document.getElementById('pq'), $res = document.getElementById('pres');
  const drawData = () => {
    const $d = document.getElementById('pdata');
    if (!$d) return;
    const type = pick?.type || (g.type === 'series' ? 'tv' : 'movie');
    const rows = [
      ['Tipo', type === 'movie' ? 'Película' : 'Serie', null],
      ['TMDB', pick ? tmdbUrl(type, pick.id).replace('https://www.', '') : 'elige el título arriba', pick ? tmdbUrl(type, pick.id) : null],
    ];
    if (type !== 'movie') rows.push(['Temporada', g.pack ? `${g.season ?? '?'} · pack con la temporada completa` : `${g.season ?? '?'} · episodio ${g.episode ?? '?'}`, null]);
    rows.push(['Magnet', magnet ? `${magnet.slice(0, 48)}…` : 'AllDebrid no da el hash de este magnet', magnet || null]);
    rows.push(['Calidad', g.quality || 'no lo dice el nombre: elígela', null]);
    rows.push(['Audio', g.audio === 'latino' ? '⚠️ parece latino: PeLis solo admite castellano' : PELIS_AUDIO[g.audio] || 'no lo dice el nombre: compruébalo', null]);
    $d.innerHTML = `
      <h3 class="row-title">2. Datos para el formulario</h3>
      <ul class="pelis-fields">${rows.map(([k, v, copy]) => `
        <li><span class="muted">${k}</span><b>${esc(v)}</b>${copy ? `<button class="btn btn-secondary btn-sm" data-copy="${esc(copy)}">Copiar</button>` : ''}</li>`).join('')}</ul>
      <p class="notice" style="margin:10px 0">Comprueba que el audio es <b>castellano de España</b> (no latino) antes de aportarlo: el nombre del archivo no siempre lo dice bien.</p>
      <p class="muted" style="margin:0 0 8px">Se copian el magnet y el enlace de TMDB (por este orden, para que en el historial del portapapeles del teclado salga arriba lo primero que pide el formulario) y se abre PeLis. Allí: elige ${type === 'movie' ? '«Película»' : '«Serie»'}, pega el enlace de TMDB y el magnet desde el portapapeles del teclado${type === 'movie' ? '' : ', pon temporada y episodio'}, revisa calidad y audio, pasa la verificación y pulsa <b>Enviar enlace</b>.</p>
      <button class="btn btn-primary block" id="pgo" ${magnet && pick ? '' : 'disabled'}>Copiar los datos y abrir PeLis</button>
      <p class="muted" style="margin:8px 0 0">Con Gboard: activa su portapapeles (icono 📋 del teclado) para tener los dos a mano sin volver aquí.</p>`;
    $d.querySelectorAll('[data-copy]').forEach(b => b.onclick = async () => {
      const ok = await copyText(b.dataset.copy);
      showMsg(ok ? 'Copiado.' : 'No se ha podido copiar.', ok ? 'ok' : 'err');
    });
    document.getElementById('pgo').onclick = async () => {
      const base = await pelisBase();
      if (!base) return showMsg('No tienes el addon PeLis en este perfil.');
      // Orden inverso al del formulario (TMDB y luego el magnet): lo último copiado sale el primero
      // en el historial del portapapeles. Con una pausa entre copias para que el teclado registre cada una.
      const $go = document.getElementById('pgo');
      $go.disabled = true; $go.textContent = 'Copiando…';
      const ok1 = await copyText(magnet);
      await sleep(900);
      const ok2 = await copyText(tmdbUrl(type, pick.id));
      await sleep(300);
      $go.disabled = false; $go.textContent = 'Copiar los datos y abrir PeLis';
      if (!ok1 || !ok2) return showMsg('No se ha podido copiar: usa los botones «Copiar» de cada dato.');
      window.open(`${base}/upload`, '_blank', 'noopener');
      showMsg('Copiados el magnet y el enlace de TMDB.', 'ok');
    };
  };
  let seq = 0;
  const search = async () => {
    const text = $q.value.trim();
    if (text.length < 2) { $res.innerHTML = ''; return; }
    const my = ++seq;
    try {
      const kind = g.type === 'series' ? 'tv' : 'movie';
      const params = { query: text };
      if (g.year && text === g.title) params[kind === 'movie' ? 'year' : 'first_air_date_year'] = g.year;
      let r = (await tmdb(`search/${kind}`, params)).results || [];
      if (!r.length) r = ((await tmdb('search/multi', { query: text })).results || []).filter(x => x.media_type === 'movie' || x.media_type === 'tv');
      if (my !== seq) return;
      const items = r.slice(0, 6).map(x => ({ type: x.media_type || kind, id: String(x.id), name: x.title || x.name, year: (x.release_date || x.first_air_date || '').slice(0, 4), poster: x.poster_path }));
      if (!pick && items[0]) pick = items[0];
      $res.innerHTML = items.length ? items.map((x, i) => `
        <li data-k="${i}" class="${pick && pick.id === x.id && pick.type === x.type ? 'sel' : ''}">
          <img loading="lazy" src="${x.poster ? IMG + 'w92' + x.poster : BLANK}" alt="">
          <div><div class="t">${esc(x.name)}</div><div class="muted">${esc(x.year || 's/f')} · ${typeLabel(x.type)}</div></div>
        </li>`).join('') : '<li class="muted">Sin resultados: cambia el título.</li>';
      $res.onclick = ev => {
        const li = ev.target.closest('li[data-k]'); if (!li) return;
        pick = items[Number(li.dataset.k)];
        $res.querySelectorAll('li').forEach(x => x.classList.toggle('sel', x === li));
        drawData();
      };
      drawData();
    } catch (e) { $res.innerHTML = `<li class="muted">${esc(e.message)}</li>`; }
  };
  let timer;
  $q.oninput = () => { clearTimeout(timer); pick = null; timer = setTimeout(search, 350); };
  drawData();
  search();
}
