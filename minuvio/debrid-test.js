'use strict';

// ---------------------------------------------------------------------------
// MiNuvio · Prueba técnica de debrid (fase 0). Temporal: se quitará cuando
// exista la sección Debrid de verdad.
//
// Comprueba desde el móvil:
//   1. Si la API de AllDebrid acepta llamadas desde la app (CORS), con el
//      sistema de PIN para conseguir la clave sin copiarla.
//   2. Si los addons del perfil (Peerflix AD, PeLis…) devuelven sus streams a la
//      app, y cómo marca cada uno los que están cacheados.
// Genera un informe para copiar y pegar (sin claves ni URL privadas).
// La clave de AllDebrid se guarda solo en este móvil (store 'alldebrid').
// ---------------------------------------------------------------------------

const AD_API = 'https://api.alldebrid.com';

// Informe de la prueba (lo que se copia). Nunca lleva claves ni URL completas.
const dtReport = { alldebrid: {}, addons: [] };
const hostOf = u => { try { return new URL(u).host; } catch { return ''; } };

// Llamada a AllDebrid con formulario (petición "simple": el navegador no hace consulta previa).
// auth: 'none' | 'bearer' (cabecera Authorization) | 'param' (apikey en el formulario).
async function adCall(path, params = {}, auth = 'none') {
  const body = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (Array.isArray(v)) v.forEach(x => body.append(`${k}[]`, x)); else if (v != null) body.append(k, v);
  }
  const key = store.get('alldebrid')?.apikey;
  const headers = {};
  if (auth === 'bearer') headers.Authorization = `Bearer ${key}`;
  if (auth === 'param') body.append('apikey', key);
  const t0 = performance.now();
  let r;
  try {
    r = await fetch(`${AD_API}${path}`, { method: 'POST', headers, body });
  } catch (e) {
    // TypeError aquí = el navegador bloqueó la llamada (CORS) o no hay red.
    return { ok: false, blocked: true, error: String(e.message || e), ms: Math.round(performance.now() - t0) };
  }
  let json = null;
  try { json = await r.json(); } catch {}
  return { ok: r.ok && json?.status === 'success', http: r.status, json, ms: Math.round(performance.now() - t0) };
}

function dtSection(id, title, body) {
  return `<div class="card" id="${id}"><h3 style="margin:0 0 8px">${esc(title)}</h3>${body}</div>`;
}
function dtSet(id, html) { const el = document.getElementById(id); if (el) el.innerHTML = html; }
const dtLine = (ok, text) => `<p style="margin:6px 0">${ok === true ? '✅' : ok === false ? '❌' : '•'} ${esc(text)}</p>`;

async function viewDebridTest() {
  const lib = await getLibrary(activeProfile()).catch(() => []);
  const firstMovie = lib.find(x => x.content_type === 'movie' && /^tt\d+$/.test(x.content_id));
  const connected = !!store.get('alldebrid')?.apikey;
  render(`
    <p><a href="#/ajustes" class="muted">‹ Ajustes</a></p>
    <h2 style="margin-top:0">Prueba debrid</h2>
    <p class="muted">Prueba técnica para preparar la sección Debrid. No cambia nada en Nuvio ni en AllDebrid (salvo crear la clave si conectas).</p>
    ${dtSection('dtAd', '1. AllDebrid', `
      <div id="dtAdOut">${connected ? dtLine(true, 'Clave de AllDebrid guardada en este móvil.') : dtLine(null, 'Sin conectar.')}</div>
      <button class="btn btn-primary block" id="dtPin">${connected ? 'Volver a conectar (PIN)' : 'Conectar AllDebrid (PIN)'}</button>
      <button class="btn btn-secondary block" id="dtMagnets" ${connected ? '' : 'disabled'}>Probar lista de magnets</button>
      ${connected ? '<button class="btn btn-danger-soft block" id="dtForget">Olvidar la clave en este móvil</button>' : ''}`)}
    ${dtSection('dtSt', '2. Streams de tus addons', `
      <label>ID de IMDb</label>
      <input id="dtId" value="${esc(firstMovie?.content_id || 'tt0111161')}" placeholder="tt…">
      <p class="muted" style="margin:4px 0 0">${firstMovie ? `Por defecto: ${esc(firstMovie.name)} (de tu biblioteca).` : ''}</p>
      <label>Tipo</label>
      <select id="dtType"><option value="movie">Película</option><option value="series">Serie</option></select>
      <div id="dtEp" style="display:none" class="btn-row">
        <input id="dtS" type="number" min="0" value="1" placeholder="Temporada">
        <input id="dtE" type="number" min="1" value="1" placeholder="Episodio">
      </div>
      <button class="btn btn-primary block" id="dtStreams">Consultar streams</button>
      <div id="dtStOut"></div>`)}
    <button class="btn btn-secondary block" id="dtCopy">Copiar informe</button>
    <p class="muted">El informe no incluye tu clave ni las direcciones privadas de los addons: solo nombres, servidores y lo que muestra cada stream.</p>`);

  document.getElementById('dtType').onchange = e => {
    document.getElementById('dtEp').style.display = e.target.value === 'series' ? 'flex' : 'none';
  };
  document.getElementById('dtPin').onclick = dtConnect;
  document.getElementById('dtMagnets').onclick = dtMagnets;
  const f = document.getElementById('dtForget');
  if (f) f.onclick = () => { store.set('alldebrid', null); showMsg('Clave olvidada en este móvil (sigue existiendo en alldebrid.com/apikeys).', 'ok'); viewDebridTest(); };
  document.getElementById('dtStreams').onclick = dtStreams;
  document.getElementById('dtCopy').onclick = async () => {
    const text = JSON.stringify({ fecha: new Date().toISOString(), ua: navigator.userAgent, ...dtReport }, null, 1);
    try { await navigator.clipboard.writeText(text); showMsg('Informe copiado: pégalo en el chat.', 'ok'); }
    catch { dtSet('dtStOut', `<textarea style="width:100%;height:240px">${esc(text)}</textarea>`); showMsg('No se pudo copiar: selecciona el texto de abajo.'); }
  };
}

// --- 1. AllDebrid: PIN → clave ---
let dtPinTimer = null;
async function dtConnect() {
  clearTimeout(dtPinTimer);
  dtSet('dtAdOut', '<div class="spinner small"></div>');
  const r = await adCall('/v4.1/pin/get');
  dtReport.alldebrid.pinGet = { ok: r.ok, blocked: !!r.blocked, http: r.http, ms: r.ms, error: r.error || r.json?.error?.code };
  if (r.blocked) {
    return dtSet('dtAdOut', dtLine(false, 'El navegador ha bloqueado la llamada a AllDebrid (CORS o sin red).') +
      `<p class="muted">${esc(r.error)}</p>`);
  }
  if (!r.ok) return dtSet('dtAdOut', dtLine(false, `AllDebrid respondió con error (HTTP ${r.http}): ${r.json?.error?.message || ''}`));
  const { pin, check, user_url: userUrl, expires_in: exp } = r.json.data;
  dtSet('dtAdOut', `${dtLine(true, 'AllDebrid acepta llamadas desde la app.')}
    <p style="font-size:28px;font-weight:700;letter-spacing:4px;text-align:center;margin:12px 0">${esc(pin)}</p>
    <a class="btn btn-primary block" href="${esc(userUrl)}" target="_blank" rel="noopener">Abrir AllDebrid para confirmar</a>
    <p class="muted" id="dtPinState">Esperando confirmación… (caduca en ${Math.round((exp || 600) / 60)} min)</p>`);
  const until = Date.now() + (exp || 600) * 1000;
  const poll = async () => {
    const c = await adCall('/v4/pin/check', { pin, check });
    if (c.ok && c.json.data?.activated && c.json.data.apikey) {
      store.set('alldebrid', { apikey: c.json.data.apikey, since: Date.now() });
      dtReport.alldebrid.pinCheck = { ok: true, ms: c.ms };
      showMsg('AllDebrid conectado.', 'ok');
      return viewDebridTest();
    }
    if (c.blocked) { dtReport.alldebrid.pinCheck = { ok: false, blocked: true }; return dtSet('dtPinState', '❌ La comprobación del PIN fue bloqueada por el navegador.'); }
    if (Date.now() > until) return dtSet('dtPinState', 'El PIN ha caducado. Vuelve a intentarlo.');
    dtPinTimer = setTimeout(poll, 4000);
  };
  dtPinTimer = setTimeout(poll, 4000);
}

// --- 1b. AllDebrid: estado de los magnets (prueba los dos modos de enviar la clave) ---
async function dtMagnets() {
  dtSet('dtAdOut', '<div class="spinner small"></div>');
  const out = [];
  let list = null;
  for (const auth of ['bearer', 'param']) {
    const r = await adCall('/v4.1/magnet/status', {}, auth);
    dtReport.alldebrid[`status_${auth}`] = { ok: r.ok, blocked: !!r.blocked, http: r.http, ms: r.ms, error: r.error || r.json?.error?.code };
    out.push(dtLine(r.ok, `Clave ${auth === 'bearer' ? 'en cabecera' : 'en formulario'}: ${r.ok ? `OK (${r.ms} ms)` : r.blocked ? 'bloqueada por el navegador' : `error ${r.json?.error?.code || r.http}`}`));
    if (r.ok && !list) list = r.json.data?.magnets || [];
  }
  if (list) {
    const arr = Array.isArray(list) ? list : Object.values(list);
    dtReport.alldebrid.magnets = { total: arr.length,
      muestra: arr.slice(0, 5).map(m => ({ statusCode: m.statusCode, status: m.status, size: m.size, downloaded: m.downloaded, speed: m.downloadSpeed, keys: Object.keys(m) })) };
    out.push(dtLine(true, `${arr.length} magnets en tu cuenta.`));
    out.push(arr.slice(0, 10).map(m => {
      const pct = m.size ? Math.round((m.downloaded || 0) / m.size * 100) : (m.statusCode === 4 ? 100 : 0);
      return `<p style="margin:4px 0;font-size:14px">${m.statusCode === 4 ? '✅' : '⏳'} ${esc(m.filename)}<br><span class="muted">${esc(m.status)} · ${pct}%</span></p>`;
    }).join(''));
  }
  dtSet('dtAdOut', out.join(''));
}

// --- 2. Streams de los addons del perfil ---
async function dtStreams() {
  const id = document.getElementById('dtId').value.trim();
  const type = document.getElementById('dtType').value;
  if (!/^tt\d+$/.test(id)) return showMsg('Escribe un ID de IMDb (tt…).');
  const sid = type === 'series' ? `${id}:${document.getElementById('dtS').value || 1}:${document.getElementById('dtE').value || 1}` : id;
  dtSet('dtStOut', '<div class="spinner small"></div>');
  const profile = activeProfile();
  const prof = (store.get('profiles') || []).find(p => p.index === profile);
  const addonProfile = prof?.usesPrimaryAddons ? PRIMARY_PROFILE : profile;
  const addons = (await table(`addons?select=url,name,enabled,sort_order&profile_id=eq.${addonProfile}&order=sort_order`)).filter(a => a.enabled !== false);
  dtReport.addons = [];
  const blocks = await Promise.all(addons.map(async a => {
    const base = addonBase(a.url);
    const rep = { addon: a.name, host: hostOf(base), consulta: `${type}/${sid}` };
    dtReport.addons.push(rep);
    let m;
    try { m = await manifestOf(base); } catch (e) { rep.manifest = `error: ${e.message}`; return dtLine(false, `${a.name}: no se pudo leer el manifest (${e.message})`); }
    const res = (m.resources || []).map(r => (typeof r === 'string' ? r : r.name));
    if (!res.includes('stream')) { rep.stream = 'no ofrece streams'; return dtLine(null, `${a.name}: no ofrece streams`); }
    const t0 = performance.now();
    let r, j;
    try {
      r = await fetch(`${base}/stream/${type}/${encodeURIComponent(sid)}.json`);
      j = await r.json();
    } catch (e) {
      rep.stream = { ok: false, error: String(e.message || e) };
      return dtLine(false, `${a.name}: llamada bloqueada o fallida (${e.message})`);
    }
    const streams = j?.streams || [];
    rep.stream = { ok: r.ok, http: r.status, ms: Math.round(performance.now() - t0), total: streams.length,
      // Lo que se ve de cada stream (para descubrir cómo marca lo cacheado). Sin URL completas.
      muestra: streams.slice(0, 12).map(s => ({ name: s.name, title: s.title, description: s.description,
        urlHost: hostOf(s.url), infoHash: !!s.infoHash, hints: s.behaviorHints ? Object.keys(s.behaviorHints) : undefined,
        bingeGroup: s.behaviorHints?.bingeGroup })) };
    const sample = streams.slice(0, 8).map(s => {
      const txt = [s.name, s.title || s.description].filter(Boolean).join('\n');
      return `<pre style="white-space:pre-wrap;font-size:12px;background:var(--bg);padding:8px;border-radius:8px;margin:6px 0">${esc(txt)}${s.url ? `\n→ ${esc(hostOf(s.url))}` : s.infoHash ? '\n→ torrent (infoHash)' : ''}</pre>`;
    }).join('');
    return `${dtLine(r.ok, `${a.name}: ${streams.length} streams (${rep.stream.ms} ms)`)}${sample}`;
  }));
  dtSet('dtStOut', blocks.join(''));
}
