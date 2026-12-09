'use strict';

// ---------------------------------------------------------------------------
// MiNuvio · Debrid (AllDebrid): descargas, subir magnets/torrents y avisos.
//
// · Conexión por PIN: la clave de AllDebrid se guarda solo en este móvil
//   (store 'alldebrid'); nunca en el código ni en el repo.
// · Lista de magnets de la cuenta con estado, progreso, velocidad y fuentes;
//   borrar y reintentar; aviso al llegar al límite de 30 activos.
// · Subir un magnet, un hash o un .torrent (pegándolo o compartiéndolo a MiNuvio).
// · Historial de cacheos en el móvil (store 'debridHist'): lo que termina
//   (listo o con error) queda pendiente hasta pulsar "Visto"; se avisa con una
//   notificación al abrir la app y, con la app abierta, en el momento.
//
// Se carga antes que app.js: aquí solo hay definiciones; usa las utilidades de
// app.js (store, render, esc, showMsg, pushLayer…) cuando se ejecuta.
// ---------------------------------------------------------------------------

const ADB_API = 'https://api.alldebrid.com';
const AD_MAX_ACTIVE = 30;
const adKey = () => store.get('alldebrid')?.apikey || null;

class AdError extends Error { constructor(code, msg) { super(msg); this.code = code; } }
const AD_ERRORS = {
  MAGNET_TOO_MANY_ACTIVE: `Ya tienes ${AD_MAX_ACTIVE} magnets activos, el máximo de AllDebrid. Espera a que terminen o borra alguno.`,
  MAGNET_MUST_BE_PREMIUM: 'Tu cuenta de AllDebrid no es premium.',
  MAGNET_NO_URI: 'No hay ningún magnet que subir.',
  MAGNET_INVALID_URI: 'El magnet no es válido.',
  MAGNET_INVALID_FILE: 'El archivo no es un .torrent válido.',
  MAGNET_FILE_UPLOAD_FAILED: 'No se ha podido subir el .torrent.',
  MAGNET_NO_SERVER: 'AllDebrid no tiene servidores libres ahora mismo. Inténtalo más tarde.',
  MAGNET_INVALID_ID: 'Ese magnet ya no existe en AllDebrid.',
  MAGNET_PROCESSING: 'El magnet aún se está procesando; inténtalo en un momento.',
  AUTH_BAD_APIKEY: 'La clave de AllDebrid ya no es válida. Vuelve a conectar en Ajustes.',
  AUTH_MISSING_APIKEY: 'Conecta AllDebrid en Ajustes.',
  AUTH_BLOCKED: 'AllDebrid ha bloqueado la clave por seguridad: revisa tu correo de AllDebrid.',
  AUTH_USER_BANNED: 'La cuenta de AllDebrid está bloqueada.',
};

// Llamada a la API (clave en la cabecera). params: formulario; file: .torrent (multipart).
async function adApi(path, params = {}, { file } = {}) {
  let body;
  if (file) { body = new FormData(); body.append('files[]', file, file.name || 'archivo.torrent'); }
  else {
    body = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) {
      if (Array.isArray(v)) v.forEach(x => body.append(`${k}[]`, x)); else if (v != null) body.append(k, v);
    }
  }
  const key = adKey();
  let r;
  try { r = await fetch(`${ADB_API}${path}`, { method: 'POST', headers: key ? { Authorization: `Bearer ${key}` } : {}, body }); }
  catch { throw new AdError('NETWORK', 'No se ha podido conectar con AllDebrid (¿sin conexión?).'); }
  let j = null;
  try { j = await r.json(); } catch {}
  if (j?.status === 'success') return j.data;
  const code = j?.error?.code || `HTTP_${r.status}`;
  throw new AdError(code, AD_ERRORS[code] || j?.error?.message || `AllDebrid respondió ${r.status}.`);
}

// ---------- Estados y formato ----------
const AD_STATUS = { 0: 'En cola', 1: 'Descargando', 2: 'Comprimiendo', 3: 'Subiendo al servidor', 4: 'Listo' };
const adActive = m => m.statusCode < 4;
const adReady = m => m.statusCode === 4;
const adFailed = m => m.statusCode > 4;
const adStatusText = m => AD_STATUS[m.statusCode] || m.status || `Error ${m.statusCode}`;
function fmtSize(b) {
  if (!b) return '';
  const u = ['B', 'KB', 'MB', 'GB', 'TB']; let i = 0;
  while (b >= 1024 && i < u.length - 1) { b /= 1024; i++; }
  return `${b.toLocaleString('es-ES', { maximumFractionDigits: b < 10 ? 1 : 0 })} ${u[i]}`;
}
const fmtSpeed = b => (b ? `${fmtSize(b)}/s` : '');
function fmtWhen(sec) {
  if (!sec) return '';
  const d = new Date(sec * 1000), now = new Date();
  const hm = d.toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' });
  if (d.toDateString() === now.toDateString()) return `hoy ${hm}`;
  const y = new Date(now); y.setDate(now.getDate() - 1);
  if (d.toDateString() === y.toDateString()) return `ayer ${hm}`;
  return d.toLocaleDateString('es-ES', { day: 'numeric', month: 'short' });
}
function adPct(m) {
  if (adReady(m)) return 100;
  return m.size ? Math.min(100, Math.round((m.downloaded || 0) / m.size * 100)) : 0;
}

// ---------- Magnets de la cuenta ----------
let adMagnets = null; // última lista leída
async function adFetchMagnets() {
  const d = await adApi('/v4.1/magnet/status');
  const list = Array.isArray(d.magnets) ? d.magnets : Object.values(d.magnets || {});
  adMagnets = list;
  return list;
}

// ---------- Historial de cacheos y avisos ----------
// debridHist: { id: { id, n, st: 'active'|'ready'|'error', up, at, msg, ack } }
// Un magnet que termina (listo o error) queda con ack=false hasta pulsar "Visto".
// Los que ya estaban cacheados al subirlos (listos en menos de 1 minuto: p. ej. al
// elegir en Nuvio un stream ya cacheado) no se avisan.
const adHist = () => store.get('debridHist') || {};
function adUpdateHist(list) {
  const h = adHist();
  const first = !store.get('debridInit'); // la primera vez, lo que ya hay no se avisa
  const fresh = [];
  for (const m of list) {
    const id = String(m.id);
    const st = adReady(m) ? 'ready' : adFailed(m) ? 'error' : 'active';
    let e = h[id];
    if (!e) e = h[id] = { id, n: m.filename, up: m.uploadDate, st: null, ack: true };
    e.n = m.filename || e.n;
    if (st !== e.st) {
      const instant = st === 'ready' && e.st === null && m.completionDate && m.uploadDate && m.completionDate - m.uploadDate < 60;
      e.st = st;
      e.msg = m.status;
      if (st === 'ready' && e.av) avOnMagnetReady(e); // lanzado con "Cachear": el título pasa a cacheado
      if (st === 'active') e.ack = true; // reintentado o aún en marcha: se vuelve a seguir
      else {
        e.at = m.completionDate || Math.floor(Date.now() / 1000);
        e.ack = first || instant;
        if (!e.ack) fresh.push(e);
      }
    }
  }
  // Borrados en AllDebrid: fuera del historial.
  const ids = new Set(list.map(m => String(m.id)));
  for (const id of Object.keys(h)) if (!ids.has(id) && !id.startsWith('pelis:')) delete h[id]; // los avisos de PeLis no son magnets
  store.set('debridHist', h);
  store.set('debridInit', true);
  return fresh;
}
const adPending = () => Object.values(adHist()).filter(e => e.ack === false).sort((a, b) => (b.at || 0) - (a.at || 0));
function adAck(ids) {
  const h = adHist();
  for (const id of ids) if (h[id]) h[id].ack = true;
  store.set('debridHist', h);
  drawTabs();
  adDrawPending();
  if (!adPending().length) adCloseNotifications();
}
// Los "Visto" pulsados en la notificación los guarda el service worker; aquí se aplican.
async function adApplySwAcks() {
  try {
    const c = await caches.open('minuvio-acks');
    const key = new URL('./__acks', location.href).href;
    const r = await c.match(key);
    if (!r) return;
    const ids = await r.json();
    await c.delete(key);
    if (ids?.length) adAck(ids.map(String));
  } catch {}
}

// Notificación (con botón "Visto"). renotify: suena de nuevo solo si hay algo nuevo.
async function adNotify(pending, renotify) {
  if (!pending.length || !('Notification' in window) || Notification.permission !== 'granted') return;
  const reg = await navigator.serviceWorker?.getRegistration();
  if (!reg) return;
  const one = pending.length === 1 ? pending[0] : null;
  const title = one ? (one.kind === 'pelis' ? `${one.n} ya está en PeLis` : one.st === 'ready' ? `${one.n} ya está cacheado` : `Ha fallado: ${one.n}`)
    : `${pending.length} avisos de Debrid`;
  const body = one ? (one.kind === 'pelis' ? one.msg : one.st === 'ready' ? 'Listo en AllDebrid.' : one.msg || 'Error en AllDebrid.')
    : pending.slice(0, 5).map(e => `${e.kind === 'pelis' ? '📮' : e.st === 'ready' ? '✅' : '⚠️'} ${e.n}`).join('\n');
  reg.showNotification(title, {
    body, tag: 'minuvio-debrid', renotify: !!renotify,
    icon: 'icons/icon-192.png', badge: 'icons/icon-192.png',
    data: { ids: pending.map(e => e.id) },
    actions: [{ action: 'ack', title: 'Visto' }],
  }).catch(() => {});
}
async function adCloseNotifications() {
  try { (await navigator.serviceWorker?.getRegistration())?.getNotifications({ tag: 'minuvio-debrid' }).then(ns => ns.forEach(n => n.close())); } catch {}
}

// Comprobación: al abrir la app (avisa de todo lo pendiente) y cada poco con la app
// abierta (avisa solo de lo nuevo).
let adChecking = false;
async function adCheck({ onOpen = false } = {}) {
  if (!adKey() || adChecking) return;
  adChecking = true;
  try {
    await adApplySwAcks();
    const fresh = adUpdateHist(await adFetchMagnets());
    drawTabs();
    if (onOpen) adNotify(adPending(), fresh.length > 0);
    else if (fresh.length) adNotify(adPending(), true);
    if (activeSection === 'debrid' && !layers.length) adDrawList();
  } catch { /* sin conexión: se reintenta en la próxima comprobación */ } finally { adChecking = false; }
}
let adBackgroundTimer = null;
let adStarted = false;
function debridStart() {
  if (adStarted) return;
  adStarted = true;
  adCheck({ onOpen: true }).then(() => pelisCheckFollowed());
  clearInterval(adBackgroundTimer);
  adBackgroundTimer = setInterval(() => { if (document.visibilityState === 'visible') adCheck(); }, 60000);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') adCheck({ onOpen: true }).then(() => pelisCheckFollowed()); });
}

// ---------- Pestaña Debrid ----------
let adFilter = 'all';
let adPollTimer = null;
let adInbox = null; // .torrent compartido pendiente de subir

async function viewDebrid() {
  clearTimeout(adPollTimer);
  if (!adKey()) {
    return render(`
      <div class="card">
        <h2 class="title">AllDebrid</h2>
        <p class="muted" style="margin-top:0">Conecta tu cuenta para ver tus descargas, subir magnets o .torrent y recibir avisos cuando algo termine de cachearse.</p>
        <button class="btn btn-primary block" id="adConnect">Conectar AllDebrid</button>
      </div>`), (document.getElementById('adConnect').onclick = () => viewAdConnect());
  }
  const canNotify = 'Notification' in window;
  render(`
    <div id="adPend"></div>
    ${avSearchCard()}
    <div id="pelisFollows"></div>
    ${canNotify && Notification.permission === 'default' ? `
    <div class="notice">
      <p style="margin:0 0 8px">Activa los avisos para enterarte cuando termine un cacheo (al abrir la app o mientras está abierta).</p>
      <button class="btn btn-primary block" id="adPerm" style="margin-top:0">Activar avisos</button>
    </div>` : ''}
    <div class="card">
      <h3 class="row-title">Subir</h3>
      <textarea id="adIn" rows="2" placeholder="Pega un magnet o un hash (uno por línea)"></textarea>
      <div class="btn-row">
        <button class="btn btn-primary grow" id="adUp">Subir</button>
        <label class="btn btn-secondary" for="adFile">.torrent</label>
      </div>
      <input type="file" id="adFile" accept=".torrent,application/x-bittorrent" class="hidden">
      <p class="muted" style="margin:10px 0 0">También puedes compartir un magnet o un .torrent con <b>Compartir → MiNuvio</b>.</p>
      <p id="adUpOut"></p>
    </div>
    <div class="ad-head">
      <h3 class="row-title" style="margin:0">Magnets <span class="muted" id="adCount"></span></h3>
      <button class="btn btn-secondary btn-sm" id="adRefresh">Actualizar</button>
    </div>
    <div class="chips" id="adChips">${[['all', 'Todos'], ['active', 'Activos'], ['ready', 'Listos'], ['error', 'Errores']]
      .map(([k, l]) => `<button class="chip-f ${adFilter === k ? 'on' : ''}" data-f="${k}">${l}</button>`).join('')}</div>
    <p class="msg info hidden" id="adLimit"></p>
    <ul class="ad-list" id="adList"><div class="spinner small"></div></ul>`);

  adDrawPending();
  const avs = document.getElementById('avSearch'); if (avs) avs.onclick = () => viewAvSearch();
  pelisDrawFollows();
  const perm = document.getElementById('adPerm');
  if (perm) perm.onclick = async () => {
    const r = await Notification.requestPermission();
    showMsg(r === 'granted' ? 'Avisos activados.' : 'Sin permiso para avisar: actívalo en los ajustes de Android si cambias de idea.', r === 'granted' ? 'ok' : 'info');
    viewDebrid();
  };
  document.getElementById('adUp').onclick = () => adUploadText(document.getElementById('adIn').value);
  document.getElementById('adFile').onchange = e => { const f = e.target.files?.[0]; if (f) adUploadFile(f); };
  document.getElementById('adRefresh').onclick = () => adRefresh();
  document.getElementById('adChips').onclick = ev => {
    const b = ev.target.closest('[data-f]'); if (!b) return;
    adFilter = b.dataset.f;
    $view.querySelectorAll('.chip-f').forEach(x => x.classList.toggle('on', x.dataset.f === adFilter));
    adDrawList();
  };
  document.getElementById('adList').onclick = adListClick;
  if (adInbox) adOfferInbox();
  if (adMagnets) adDrawList();
  adRefresh();
}

async function adRefresh() {
  clearTimeout(adPollTimer);
  try {
    const list = await adFetchMagnets();
    const fresh = adUpdateHist(list);
    if (fresh.length) adNotify(adPending(), true);
    drawTabs();
    if (activeSection !== 'debrid') return;
    adDrawList();
    // Con descargas en marcha se actualiza cada 5 s; si no, cada 30 s (en pausa si hay una confirmación abierta).
    const wait = list.some(adActive) ? 5000 : 30000;
    const tick = () => {
      if (activeSection !== 'debrid') return;
      if (document.visibilityState !== 'visible' || layers.length) { adPollTimer = setTimeout(tick, 5000); return; }
      adRefresh();
    };
    adPollTimer = setTimeout(tick, wait);
  } catch (e) {
    if (activeSection !== 'debrid') return;
    const $l = document.getElementById('adList');
    if ($l) $l.innerHTML = `<p class="msg err">${esc(e.message)}</p>`;
  }
}

// Tarjeta "Terminados sin ver" (se refresca sola al llegar algo nuevo o al pulsar "Visto").
function adDrawPending() {
  const $p = document.getElementById('adPend');
  if (!$p) return;
  const pend = adPending();
  $p.innerHTML = pend.length ? `
    <div class="card ad-pending">
      <h3 class="row-title">Terminados sin ver <span class="muted">· ${pend.length}</span></h3>
      <ul class="ad-plist">${pend.map(e => `
        <li><span>${e.kind === 'pelis' ? '📮' : e.st === 'ready' ? '✅' : '⚠️'}</span><div class="grow"><div class="t">${esc(e.n)}</div>
          <div class="muted">${e.kind === 'pelis' ? esc(e.msg) : e.st === 'ready' ? 'Cacheado' : esc(e.msg || 'Error')} · ${esc(fmtWhen(e.at))}</div></div>
          <button class="btn btn-secondary btn-sm" data-ack="${esc(e.id)}">Visto</button></li>`).join('')}</ul>
      ${pend.length > 1 ? '<button class="btn btn-primary block" id="adAckAll">Marcar todo como visto</button>' : ''}
    </div>` : '';
  $p.querySelectorAll('[data-ack]').forEach(b => b.onclick = () => adAck([b.dataset.ack]));
  const all = document.getElementById('adAckAll');
  if (all) all.onclick = () => adAck(pend.map(e => e.id));
}
function adDrawList() {
  adDrawPending();
  const $l = document.getElementById('adList');
  if (!$l || !adMagnets) return;
  const list = adMagnets;
  const active = list.filter(adActive).length;
  document.getElementById('adCount').textContent = `· ${list.length} · ${active}/${AD_MAX_ACTIVE} activos`;
  const $lim = document.getElementById('adLimit');
  $lim.classList.toggle('hidden', active < AD_MAX_ACTIVE - 3);
  $lim.className = `msg ${active >= AD_MAX_ACTIVE ? 'err' : 'info'}${active < AD_MAX_ACTIVE - 3 ? ' hidden' : ''}`;
  $lim.textContent = active >= AD_MAX_ACTIVE
    ? `Has llegado al límite de ${AD_MAX_ACTIVE} magnets activos: no se pueden subir más hasta que terminen o borres alguno.`
    : `Tienes ${active} de ${AD_MAX_ACTIVE} magnets activos: cerca del límite de AllDebrid.`;
  const shown = list.filter(m => adFilter === 'all' || (adFilter === 'active' && adActive(m)) || (adFilter === 'ready' && adReady(m)) || (adFilter === 'error' && adFailed(m)))
    .sort((a, b) => (adActive(b) - adActive(a)) || ((b.uploadDate || 0) - (a.uploadDate || 0)));
  const open = new Set([...$l.querySelectorAll('.ad-item.open')].map(x => x.dataset.id));
  $l.innerHTML = shown.length ? shown.map(m => {
    const pct = adPct(m);
    const info = [adStatusText(m), adActive(m) ? `${pct} %` : '', fmtSpeed(m.downloadSpeed), adActive(m) && m.seeders != null ? `${m.seeders} fuentes` : '', fmtSize(m.size),
      fmtWhen(adReady(m) ? m.completionDate : m.uploadDate)].filter(Boolean).join(' · ');
    return `
    <li class="ad-item ${open.has(String(m.id)) ? 'open' : ''}" data-id="${m.id}">
      <div class="ad-top"><span class="ad-ico">${adReady(m) ? '✅' : adFailed(m) ? '⚠️' : '⏳'}</span><div class="t">${esc(m.filename || 'Sin nombre')}</div></div>
      ${adActive(m) ? `<div class="bar"><span style="width:${pct}%"></span></div>` : ''}
      <div class="muted">${esc(info)}</div>
      <div class="ad-actions btn-row">
        ${adFailed(m) ? '<button class="btn btn-secondary btn-sm" data-act="restart">Reintentar</button>' : ''}
        ${adReady(m) && m.hash ? '<button class="btn btn-secondary btn-sm" data-act="pelis">Aportar a PeLis</button>' : ''}
        <button class="btn btn-danger-soft btn-sm" data-act="delete">Borrar</button>
      </div>
      <div class="ad-confirm hidden"></div>
    </li>`;
  }).join('') : `<p class="muted">${adFilter === 'all' ? 'No hay magnets en tu cuenta.' : 'No hay ninguno en este apartado.'}</p>`;
}

// Tocar un magnet muestra sus acciones; Borrar pide confirmación (atrás la cierra).
async function adListClick(ev) {
  const $it = ev.target.closest('.ad-item'); if (!$it) return;
  const id = $it.dataset.id;
  const m = (adMagnets || []).find(x => String(x.id) === id);
  const act = ev.target.closest('[data-act]')?.dataset.act;
  const $c = $it.querySelector('.ad-confirm');
  if (!act) { if (!ev.target.closest('.ad-confirm')) $it.classList.toggle('open'); return; }
  if (act === 'pelis') return viewPelisContribute(m);
  if (act === 'restart') {
    ev.target.disabled = true;
    try { await adApi('/v4/magnet/restart', { id }); showMsg(`Reintentando: ${m?.filename || ''}`, 'ok'); adRefresh(); }
    catch (e) { showMsg(e.message); ev.target.disabled = false; }
    return;
  }
  if (act === 'delete') {
    const hide = () => { $c.classList.add('hidden'); $c.innerHTML = ''; };
    pushLayer(hide);
    $c.innerHTML = `<div class="confirm"><p style="margin:0 0 10px">¿Borrar <b>${esc(m?.filename || 'este magnet')}</b> de AllDebrid?${adReady(m || {}) ? ' Dejará de estar cacheado en tu cuenta.' : ''}</p>
      <div class="btn-row"><button class="btn btn-secondary" data-c="no">No</button><button class="btn btn-danger" data-c="yes">Sí, borrar</button></div></div>`;
    $c.classList.remove('hidden');
    $c.querySelector('[data-c="no"]').onclick = backLayer;
    $c.querySelector('[data-c="yes"]').onclick = async e2 => {
      e2.target.disabled = true;
      try {
        await adApi('/v4/magnet/delete', { id });
        backLayer();
        adMagnets = (adMagnets || []).filter(x => String(x.id) !== id);
        adAck([id]);
        showMsg(`Borrado: ${m?.filename || ''}`, 'ok');
        adDrawList();
      } catch (err) { showMsg(err.message); e2.target.disabled = false; }
    };
  }
}

// ---------- Subir ----------
// Magnets (magnet:?xt=urn:btih:…) y hashes sueltos (40 hex o 32 base32), uno por línea o mezclados.
function adExtractMagnets(text) {
  const t = String(text || '');
  const out = [...t.matchAll(/magnet:\?[^\s"'<>]+/gi)].map(m => m[0]);
  const rest = t.replace(/magnet:\?[^\s"'<>]+/gi, ' ');
  for (const h of rest.match(/\b([a-f0-9]{40}|[a-z2-7]{32})\b/gi) || []) out.push(h);
  return [...new Set(out)];
}
const adHasMagnet = text => adExtractMagnets(text).some(x => /^magnet:/i.test(x)) || /^\s*[a-f0-9]{40}\s*$/i.test(String(text || ''));

function adUpResult(lines) {
  const $o = document.getElementById('adUpOut');
  if ($o) $o.innerHTML = lines.map(l => `<span class="msg ${l.kind} ad-up">${esc(l.text)}</span>`).join('');
}
function adTrackUploaded(items) {
  const h = adHist();
  for (const it of items) {
    if (!it.id) continue;
    // Ya cacheado al subir: no hay nada que avisar. Si no, se sigue hasta que termine.
    h[String(it.id)] = { id: String(it.id), n: it.name, up: Math.floor(Date.now() / 1000), st: it.ready ? 'ready' : 'active', ack: true };
  }
  store.set('debridHist', h);
}
async function adUploadText(text) {
  const list = adExtractMagnets(text);
  if (!list.length) return adUpResult([{ kind: 'err', text: 'No encuentro ningún magnet ni hash en el texto.' }]);
  adUpResult([{ kind: 'info', text: 'Subiendo…' }]);
  try {
    const d = await adApi('/v4/magnet/upload', { magnets: list });
    const res = d.magnets || [];
    adTrackUploaded(res.filter(x => !x.error));
    adUpResult(res.map(x => x.error
      ? { kind: 'err', text: `${AD_ERRORS[x.error.code] || x.error.message}${x.magnet ? '' : ''}` }
      : { kind: x.ready ? 'ok' : 'info', text: x.ready ? `✅ Ya estaba cacheado: ${x.name}` : `⏳ Añadido, descargando: ${x.name}` }));
    const $in = document.getElementById('adIn'); if ($in) $in.value = '';
    adRefresh();
  } catch (e) { adUpResult([{ kind: 'err', text: e.message }]); }
}
async function adUploadFile(file) {
  adUpResult([{ kind: 'info', text: `Subiendo ${file.name}…` }]);
  try {
    const d = await adApi('/v4/magnet/upload/file', {}, { file });
    const x = (d.files || [])[0] || {};
    if (x.error) return adUpResult([{ kind: 'err', text: AD_ERRORS[x.error.code] || x.error.message }]);
    adTrackUploaded([x]);
    adUpResult([{ kind: x.ready ? 'ok' : 'info', text: x.ready ? `✅ Ya estaba cacheado: ${x.name}` : `⏳ Añadido, descargando: ${x.name}` }]);
    adRefresh();
  } catch (e) { adUpResult([{ kind: 'err', text: e.message }]); }
}

// ---------- Lo compartido a MiNuvio (magnet o .torrent) ----------
// Se lleva a la pestaña Debrid con lo recibido ya puesto; se sube al pulsar "Subir".
function debridShared({ text, file } = {}) {
  setSection('debrid');
  if (file) adInbox = file;
  viewDebrid().then(() => {
    if (text) {
      const $in = document.getElementById('adIn');
      if ($in) { $in.value = adExtractMagnets(text).join('\n'); showMsg('Magnet recibido: pulsa «Subir» para mandarlo a AllDebrid.', 'info'); }
    }
  });
  if (!adKey()) showMsg('Para subir magnets, conecta antes AllDebrid.', 'info');
}
function adOfferInbox() {
  const f = adInbox;
  if (!f || !document.getElementById('adUpOut')) return;
  document.getElementById('adUpOut').innerHTML = `
    <span class="msg info ad-up">Archivo recibido: <b>${esc(f.name || 'archivo.torrent')}</b></span>
    <button class="btn btn-primary block" id="adInboxGo">Subir este .torrent</button>`;
  document.getElementById('adInboxGo').onclick = () => { adInbox = null; adUploadFile(f); };
}
// El service worker guarda el .torrent compartido; aquí se recoge.
async function adTakeSharedFile() {
  try {
    const c = await caches.open('minuvio-share');
    const key = new URL('./__shared-torrent', location.href).href;
    const r = await c.match(key);
    if (!r) return null;
    const name = decodeURIComponent(r.headers.get('x-name') || 'archivo.torrent');
    const blob = await r.blob();
    await c.delete(key);
    return new File([blob], name, { type: 'application/x-bittorrent' });
  } catch { return null; }
}

// ---------- Conectar (PIN) ----------
// Capa sobre la pantalla actual: atrás vuelve donde se estaba.
let adPinTimer = null;
async function viewAdConnect() {
  const back = activeSection === 'ajustes' ? () => viewSettings() : () => viewDebrid();
  pushLayer(() => { clearTimeout(adPinTimer); back(); });
  render(`
    <button class="btn btn-secondary btn-sm back" id="back">‹ Volver</button>
    <div class="card">
      <h2 class="title">Conectar AllDebrid</h2>
      <div id="adPinOut"><div class="spinner small"></div></div>
    </div>`);
  document.getElementById('back').onclick = backLayer;
  let r;
  try { r = await adApi('/v4.1/pin/get'); } catch (e) { return (document.getElementById('adPinOut').innerHTML = `<p class="msg err">${esc(e.message)}</p>`); }
  const { pin, check, user_url: userUrl, expires_in: exp } = r;
  const $o = document.getElementById('adPinOut');
  if (!$o) return;
  $o.innerHTML = `
    <p style="margin:0">1. Pulsa el botón y confirma este código en la web de AllDebrid:</p>
    <p class="ad-pin">${esc(pin)}</p>
    <a class="btn btn-primary block" href="${esc(userUrl)}" target="_blank" rel="noopener">Abrir AllDebrid</a>
    <p class="muted" style="margin:12px 0 0">2. Vuelve a MiNuvio: la conexión se completa sola. La clave se guarda solo en este móvil.</p>
    <p class="muted" id="adPinState">Esperando confirmación… (el código caduca en ${Math.round((exp || 600) / 60)} min)</p>`;
  const until = Date.now() + (exp || 600) * 1000;
  const poll = async () => {
    if (!document.getElementById('adPinState')) return; // se salió de la pantalla
    try {
      const c = await adApi('/v4/pin/check', { pin, check });
      if (c?.activated && c.apikey) {
        store.set('alldebrid', { apikey: c.apikey, since: Date.now() });
        store.set('debridInit', false); // lo que ya hay en la cuenta no se avisa
        showMsg('AllDebrid conectado.', 'ok');
        backLayer();
        setTimeout(() => adCheck(), 500);
        return;
      }
    } catch { /* se sigue esperando */ }
    if (Date.now() > until) { const s = document.getElementById('adPinState'); if (s) s.textContent = 'El código ha caducado. Vuelve a intentarlo.'; return; }
    adPinTimer = setTimeout(poll, 4000);
  };
  adPinTimer = setTimeout(poll, 4000);
}

// Bloque de Ajustes: estado de la conexión, conectar/desconectar y avisos.
function adSettingsCard() {
  const on = !!adKey();
  const perm = 'Notification' in window ? Notification.permission : 'unsupported';
  return `
    <div class="card">
      <label style="margin-top:0">AllDebrid</label>
      <p style="margin:4px 0 0;font-size:18px;font-weight:700">${on ? 'Conectado' : 'Sin conectar'}</p>
      ${on ? `<p class="muted" style="margin:2px 0 0">Avisos: ${perm === 'granted' ? 'activados' : perm === 'denied' ? 'bloqueados en Android' : perm === 'unsupported' ? 'no disponibles' : 'sin activar'}</p>` : ''}
      ${on ? `${perm === 'default' ? '<button class="btn btn-primary block" id="adPermS">Activar avisos</button>' : ''}
        <button class="btn btn-danger-soft block" id="adOff">Desconectar AllDebrid</button>`
      : '<button class="btn btn-primary block" id="adOn">Conectar AllDebrid</button>'}
      ${on ? `<label class="check" style="margin-top:14px"><input type="checkbox" id="avOn" ${avEnabled() ? 'checked' : ''}> Comprobar si está cacheado</label>
        <p class="muted" style="margin:4px 0 0">Estado en Biblioteca y en las fichas, Cachear, buscar por título y seguir lo pedido a PeLis. Pregunta a tus addons, y PeLis bloquea la configuración (también en Nuvio) si recibe demasiadas consultas.</p>` : ''}
    </div>`;
}
function adSettingsBind() {
  const on = document.getElementById('adOn'); if (on) on.onclick = () => viewAdConnect();
  const off = document.getElementById('adOff');
  if (off) off.onclick = () => {
    store.set('alldebrid', null); store.set('debridHist', {}); store.set('debridInit', false);
    adMagnets = null; drawTabs(); adCloseNotifications();
    showMsg('AllDebrid desconectado en este móvil. La clave sigue existiendo en alldebrid.com/apikeys; puedes borrarla allí.', 'ok');
    viewSettings();
  };
  const av = document.getElementById('avOn');
  if (av) av.onchange = () => { store.set('avOn', av.checked); showMsg(av.checked ? 'Comprobación activada.' : 'Comprobación desactivada: la app ya no pregunta a tus addons.', 'ok'); };
  const p = document.getElementById('adPermS');
  if (p) p.onclick = async () => { await Notification.requestPermission(); viewSettings(); };
}
