'use strict';

// ---------------------------------------------------------------------------
// IMDB2nuvio
// Recibe una ficha de IMDb compartida desde Android (el ID tt… va en la URL),
// la completa con TMDB y la añade a la biblioteca de un perfil de Nuvio.
// También acepta fichas de FilmAffinity (vía Wikidata o búsqueda en TMDB).
// Todo corre en el móvil: no hay servidor propio.
// ---------------------------------------------------------------------------

const NUVIO = 'https://api.nuvio.tv';
// Clave pública (rol anon) de Nuvio: es la misma que lleva su web/app y solo sirve junto a un login.
const NUVIO_ANON_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJyb2xlIjoiYW5vbiIsImlzcyI6InN1cGFiYXNlIiwiaWF0IjoxNzgxNTIxMzQ2LCJleHAiOjE5MzkyMDEzNDZ9.tmQaj682pwzehpqlgCDMnySOqiUvpgRbrE43T4VJpDI';
const CLIENT_ID = 'imdb2nuvio-pwa';
const STORE_KEY = 'imdb2nuvio';
// Conserva la sesión de la versión anterior (FA → Nuvio).
try { if (!localStorage.getItem(STORE_KEY) && localStorage.getItem('fa2nuvio')) localStorage.setItem(STORE_KEY, localStorage.getItem('fa2nuvio')); } catch {}
const IMG = 'https://image.tmdb.org/t/p/';
// Clave v3 de TMDB (cuenta dedicada a esta app; solo lectura).
const TMDB_KEY = 'fdf822aeb789f3611029caa0ef184493';

// ---------- Estado guardado en el móvil ----------
const store = {
  data: (() => { try { return JSON.parse(localStorage.getItem(STORE_KEY)) || {}; } catch { return {}; } })(),
  get(k) { return this.data[k]; },
  set(k, v) { this.data[k] = v; try { localStorage.setItem(STORE_KEY, JSON.stringify(this.data)); } catch {} },
};
if (!store.get('map')) store.set('map', {});

// ---------- Utilidades de interfaz ----------
const $view = document.getElementById('view');
const $msg = document.getElementById('msg');
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
function showMsg(text, kind = 'err') { $msg.innerHTML = text ? `<div class="msg ${kind}">${esc(text)}</div>` : ''; }
function render(html) { $view.innerHTML = html; window.scrollTo(0, 0); }
function loading(text) { render(`<div class="spinner"></div><p class="center muted">${esc(text || 'Cargando…')}</p>`); }
const typeLabel = t => (t === 'movie' ? 'Película' : 'Serie');

// ---------- Lectura de lo compartido ----------
function extractImdbId(...texts) {
  for (const t of texts) {
    const m = String(t || '').match(/imdb\.com\/\S*?\b(tt\d{6,10})/i) || String(t || '').match(/^\s*(tt\d{6,10})\s*$/i);
    if (m) return m[1].toLowerCase();
  }
  return null;
}
function extractFaId(...texts) {
  for (const t of texts) {
    const m = String(t || '').match(/filmaffinity\.com\/[a-z]{2}\/film(\d+)\.html/i);
    if (m) return m[1];
  }
  return null;
}

// ---------- Nuvio (Supabase) ----------
function nuvioHeaders(token) {
  const h = { apikey: NUVIO_ANON_KEY, 'Content-Type': 'application/json' };
  if (token) h.Authorization = 'Bearer ' + token;
  return h;
}
function saveSession(j) {
  store.set('session', {
    access_token: j.access_token,
    refresh_token: j.refresh_token,
    expires_at: Date.now() + (j.expires_in || 3600) * 1000,
  });
}
async function login(email, password) {
  const r = await fetch(`${NUVIO}/auth/v1/token?grant_type=password`, {
    method: 'POST', headers: nuvioHeaders(), body: JSON.stringify({ email, password }),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || !j.access_token) throw new Error('Login fallido: revisa email y contraseña de Nuvio.');
  saveSession(j);
  store.set('email', email);
}
async function token() {
  const s = store.get('session');
  if (!s) throw new NeedLogin();
  if (Date.now() < s.expires_at - 60000) return s.access_token;
  const r = await fetch(`${NUVIO}/auth/v1/token?grant_type=refresh_token`, {
    method: 'POST', headers: nuvioHeaders(), body: JSON.stringify({ refresh_token: s.refresh_token }),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || !j.access_token) { store.set('session', null); throw new NeedLogin(); }
  saveSession(j);
  return j.access_token;
}
class NeedLogin extends Error { constructor() { super('Tienes que volver a iniciar sesión en Nuvio.'); } }
async function rpc(name, args = {}) {
  const r = await fetch(`${NUVIO}/rest/v1/rpc/${name}`, {
    method: 'POST', headers: nuvioHeaders(await token()), body: JSON.stringify(args),
  });
  const txt = await r.text();
  if (r.status === 401) { store.set('session', null); throw new NeedLogin(); }
  if (!r.ok) throw new Error(`Nuvio respondió ${r.status} en ${name}: ${txt.slice(0, 200)}`);
  return txt ? JSON.parse(txt) : null;
}
async function loadProfiles() {
  const list = await rpc('sync_pull_profiles');
  const profiles = (list || [])
    .map(p => ({ index: p.profile_index, name: p.name, color: p.avatar_color_hex }))
    .sort((a, b) => a.index - b.index);
  store.set('profiles', profiles);
  if (!profiles.some(p => p.index === store.get('profile'))) store.set('profile', profiles[0]?.index ?? 1);
  return profiles;
}
const pullLibrary = profile => rpc('sync_pull_library', { p_profile_id: profile }).then(l => l || []);

// ---------- TMDB ----------
async function tmdb(path, params = {}) {
  const key = TMDB_KEY;
  const u = new URL(`https://api.themoviedb.org/3/${path}`);
  u.searchParams.set('language', 'es-ES');
  for (const [k, v] of Object.entries(params)) u.searchParams.set(k, v);
  const headers = {};
  if (key.startsWith('eyJ')) headers.Authorization = 'Bearer ' + key; else u.searchParams.set('api_key', key);
  const r = await fetch(u, { headers });
  if (r.status === 401) throw new Error('TMDB ha rechazado la clave de la app.');
  if (!r.ok) throw new Error(`TMDB respondió ${r.status}.`);
  return r.json();
}

// ---------- Wikidata: ID de FilmAffinity → TMDB / IMDb ----------
async function wikidataLookup(faId) {
  const q = `SELECT ?imdb ?tm ?tt WHERE { ?i wdt:P480 "${faId}". OPTIONAL{?i wdt:P345 ?imdb} OPTIONAL{?i wdt:P4947 ?tm} OPTIONAL{?i wdt:P4983 ?tt} } LIMIT 1`;
  const r = await fetch('https://query.wikidata.org/sparql?format=json&query=' + encodeURIComponent(q), {
    headers: { Accept: 'application/sparql-results+json' },
  });
  if (!r.ok) return null;
  const b = (await r.json()).results.bindings[0];
  if (!b) return null;
  if (b.tm) return { type: 'movie', id: b.tm.value };
  if (b.tt) return { type: 'tv', id: b.tt.value };
  if (b.imdb) {
    const f = await tmdb(`find/${b.imdb.value}`, { external_source: 'imdb_id' });
    if (f.movie_results?.[0]) return { type: 'movie', id: String(f.movie_results[0].id) };
    if (f.tv_results?.[0]) return { type: 'tv', id: String(f.tv_results[0].id) };
  }
  return null;
}

// ---------- Ficha completa en el formato de la biblioteca de Nuvio ----------
async function buildItem({ type, id }) {
  const d = await tmdb(`${type}/${id}`, { append_to_response: 'external_ids,images', include_image_language: 'es,en,null' });
  const imdb = d.external_ids?.imdb_id || d.imdb_id || null;
  let release = '';
  if (type === 'movie') release = (d.release_date || '').slice(0, 4);
  else {
    const y1 = (d.first_air_date || '').slice(0, 4);
    const y2 = (d.last_air_date || '').slice(0, 4);
    release = y1 ? (d.in_production || !y2 ? `${y1}–` : (y1 === y2 ? y1 : `${y1}–${y2}`)) : '';
  }
  const logos = d.images?.logos || [];
  const logo = logos.find(l => l.iso_639_1 === 'es') || logos.find(l => l.iso_639_1 === 'en') || logos[0];
  const item = {
    content_id: imdb || `tmdb:${id}`,
    content_type: type === 'movie' ? 'movie' : 'series',
    name: d.title || d.name,
    poster: d.poster_path ? `${IMG}w500${d.poster_path}` : null,
    poster_shape: 'POSTER',
    background: d.backdrop_path ? `${IMG}w1280${d.backdrop_path}` : null,
    logo: logo ? `${IMG}w500${logo.file_path}` : null,
    description: d.overview || null,
    release_info: release || null,
    imdb_rating: d.vote_average ? Math.round(d.vote_average * 10) / 10 : null,
    genres: (d.genres || []).map(g => g.name),
    added_at: Date.now(),
  };
  for (const k of Object.keys(item)) if (item[k] === null) delete item[k];
  return { item, hasImdb: !!imdb };
}

// ---------- Añadir a la biblioteca (con red de seguridad) ----------
const LIB_FIELDS = ['content_id', 'content_type', 'name', 'poster', 'poster_shape', 'background', 'description',
  'release_info', 'imdb_rating', 'genres', 'addon_base_url', 'added_at', 'logo'];
const slim = it => Object.fromEntries(LIB_FIELDS.filter(k => it[k] != null).map(k => [k, it[k]]));

async function addToLibrary(profile, item) {
  const before = await pullLibrary(profile);
  await rpc('sync_push_library_items', { p_profile_id: profile, p_origin_client_id: CLIENT_ID, p_items: [item] });
  const after = await pullLibrary(profile);
  const afterIds = new Set(after.map(x => x.content_id));
  if (!afterIds.has(item.content_id)) throw new Error('Nuvio no ha guardado el título (no aparece al releer la biblioteca).');
  // Si por lo que sea la llamada hubiera sustituido la biblioteca, se restauran los que falten.
  const missing = before.filter(x => !afterIds.has(x.content_id));
  if (missing.length) {
    await rpc('sync_push_library_items', { p_profile_id: profile, p_origin_client_id: CLIENT_ID, p_items: missing.map(slim) });
    return { restored: missing.length };
  }
  return { restored: 0 };
}

// ---------- Pantallas ----------
let current = { faId: null };

function needsSetup() { return !store.get('session'); }

function viewSettings(note) {
  const profiles = store.get('profiles') || [];
  const logged = !!store.get('session');
  render(`
    <div class="card">
      ${note ? `<p class="muted">${esc(note)}</p>` : ''}
      <label>Email de Nuvio</label>
      <input id="email" type="email" autocomplete="username" value="${esc(store.get('email') || '')}">
      <label>Contraseña ${logged ? '(solo para volver a entrar)' : ''}</label>
      <input id="password" type="password" autocomplete="current-password" placeholder="${logged ? 'Sesión iniciada' : ''}">
      <p class="muted">La contraseña no se guarda: solo se usa para iniciar sesión.</p>
      <button class="primary" id="save">${logged ? 'Guardar' : 'Guardar e iniciar sesión'}</button>
    </div>
    ${profiles.length ? `
    <div class="card">
      <label>Perfil por defecto</label>
      <select id="defProfile">${profiles.map(p => `<option value="${p.index}" ${p.index === store.get('profile') ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}</select>
    </div>` : ''}
    ${logged ? `<button class="secondary" id="logout">Cerrar sesión de Nuvio</button>` : ''}
    <button class="secondary" id="back">Volver</button>`);

  document.getElementById('save').onclick = async () => {
    showMsg('');
    const email = document.getElementById('email').value.trim();
    const password = document.getElementById('password').value;
    try {
      if (password || !store.get('session')) {
        if (!email || !password) return showMsg('Escribe email y contraseña de Nuvio.');
        loading('Iniciando sesión…');
        await login(email, password);
      }
      loading('Cargando perfiles…');
      await loadProfiles();
      showMsg('Ajustes guardados.', 'ok');
      const pf = store.get('pendingFa'); store.set('pendingFa', null);
      start(pf || null);
    } catch (e) { showMsg(e.message); viewSettings(); }
  };
  const sel = document.getElementById('defProfile');
  if (sel) sel.onchange = () => store.set('profile', Number(sel.value));
  const lo = document.getElementById('logout');
  if (lo) lo.onclick = () => { store.set('session', null); showMsg('Sesión cerrada.', 'ok'); viewSettings(); };
  document.getElementById('back').onclick = () => { showMsg(''); start(); };
}

function viewHome() {
  render(`
    <div class="card">
      <p style="margin-top:0">En la ficha de IMDb pulsa <b>Compartir</b> y elige <b>IMDB2nuvio</b>.</p>
      <p class="muted">También puedes pegar aquí un enlace de IMDb (o de FilmAffinity):</p>
      <input id="paste" placeholder="https://www.imdb.com/title/tt…" inputmode="url">
      <button class="primary" id="go">Buscar ficha</button>
      <button class="secondary" id="manual">Buscar por título en TMDB</button>
    </div>`);
  document.getElementById('go').onclick = () => {
    const v = document.getElementById('paste').value;
    const imdb = extractImdbId(v), fa = extractFaId(v);
    if (!imdb && !fa) return showMsg('Ese enlace no parece una ficha de IMDb ni de FilmAffinity.');
    showMsg(''); imdb ? handleImdb(imdb) : handleFa(fa);
  };
  document.getElementById('manual').onclick = () => { current.faId = null; viewSearch(''); };
}

async function handleImdb(imdbId) {
  current.faId = null;
  loading('Buscando la ficha…');
  try {
    const f = await tmdb(`find/${imdbId}`, { external_source: 'imdb_id' });
    if (f.movie_results?.[0]) return viewConfirm({ type: 'movie', id: String(f.movie_results[0].id) });
    if (f.tv_results?.[0]) return viewConfirm({ type: 'tv', id: String(f.tv_results[0].id) });
    // Enlace a un episodio: se añade la serie a la que pertenece.
    const ep = f.tv_episode_results?.[0] || f.tv_season_results?.[0];
    if (ep?.show_id) return viewConfirm({ type: 'tv', id: String(ep.show_id) });
    showMsg(`TMDB no conoce ${imdbId}. Búscalo por título:`, 'info');
    viewSearch('');
  } catch (e) { onError(e); }
}

async function handleFa(faId) {
  current.faId = faId;
  loading('Buscando la ficha…');
  try {
    let ref = store.get('map')[faId];
    if (!ref) ref = await wikidataLookup(faId);
    if (ref) return viewConfirm(ref);
    showMsg('No la he encontrado automáticamente. Búscala por título:', 'info');
    viewSearch('');
  } catch (e) { onError(e); }
}

function viewSearch(q) {
  render(`
    <div class="card">
      <input id="q" placeholder="Título de la película o serie" value="${esc(q)}" autocomplete="off">
      <ul class="results" id="res"></ul>
      ${current.faId ? `<p class="muted">Ficha de FilmAffinity: <a href="https://www.filmaffinity.com/es/film${esc(current.faId)}.html" target="_blank" rel="noopener">abrir</a></p>` : ''}
    </div>
    <button class="secondary" id="back">Volver</button>`);
  const $q = document.getElementById('q');
  const $res = document.getElementById('res');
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
          <img loading="lazy" src="${r.poster_path ? IMG + 'w92' + r.poster_path : ''}" alt="">
          <div><div class="t">${esc(r.title || r.name)}</div>
          <div class="muted">${esc(((r.release_date || r.first_air_date || '').slice(0, 4)) || 's/f')} · ${typeLabel(r.media_type)}${(r.original_title || r.original_name) && (r.original_title || r.original_name) !== (r.title || r.name) ? ' · ' + esc(r.original_title || r.original_name) : ''}</div></div>
        </li>`).join('') : '<li class="muted">Sin resultados</li>';
    } catch (e) { showMsg(e.message); }
  };
  $q.oninput = () => { clearTimeout(timer); timer = setTimeout(search, 300); };
  $res.onclick = ev => {
    const li = ev.target.closest('li[data-id]');
    if (!li) return;
    showMsg('');
    viewConfirm({ type: li.dataset.type, id: li.dataset.id });
  };
  document.getElementById('back').onclick = () => { showMsg(''); current.faId = null; viewHome(); };
  $q.focus();
  if (q) search();
}

async function viewConfirm(ref) {
  loading('Preparando la ficha…');
  let built;
  try { built = await buildItem(ref); } catch (e) { return onError(e); }
  const { item, hasImdb } = built;
  const profiles = store.get('profiles') || [];
  render(`
    <div class="card">
      <div class="hero">
        <img src="${esc(item.poster || '')}" alt="">
        <div>
          <h2>${esc(item.name)}</h2>
          <span class="badge">${typeLabel(ref.type)}</span>${item.release_info ? `<span class="badge">${esc(item.release_info)}</span>` : ''}
          ${item.genres?.length ? `<p class="muted" style="margin:8px 0 0">${esc(item.genres.join(', '))}</p>` : ''}
        </div>
      </div>
      ${item.description ? `<p class="overview">${esc(item.description)}</p>` : ''}
      ${hasImdb ? '' : '<p class="msg info">Este título no tiene ID de IMDb; se guardará con su ID de TMDB y puede que Nuvio lo muestre peor.</p>'}
      <label>Perfil</label>
      <select id="profile">${profiles.map(p => `<option value="${p.index}" ${p.index === store.get('profile') ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}</select>
      <p class="muted" id="status">Comprobando la biblioteca…</p>
      <button class="primary" id="add" disabled>Añadir a la biblioteca</button>
    </div>
    <button class="secondary" id="other">No es este: buscar otro</button>`);

  const $p = document.getElementById('profile');
  const $status = document.getElementById('status');
  const $add = document.getElementById('add');
  const check = async () => {
    $add.disabled = true; $status.textContent = 'Comprobando la biblioteca…';
    try {
      const lib = await pullLibrary(Number($p.value));
      const there = lib.some(x => x.content_id === item.content_id);
      $status.textContent = there ? `Ya está en la biblioteca de ${profiles.find(p => p.index === Number($p.value))?.name}.` : '';
      $add.classList.toggle('hidden', there);
      $add.disabled = there;
    } catch (e) { onError(e); }
  };
  $p.onchange = check;
  $add.onclick = async () => {
    $add.disabled = true; $status.textContent = 'Añadiendo…';
    const profile = Number($p.value);
    try {
      item.added_at = Date.now();
      const res = await addToLibrary(profile, item);
      if (current.faId) { const m = store.get('map'); m[current.faId] = ref; store.set('map', m); }
      viewDone(item, profiles.find(p => p.index === profile)?.name, res.restored);
    } catch (e) { onError(e); }
  };
  document.getElementById('other').onclick = () => viewSearch(item.name);
  check();
}

function viewDone(item, profileName, restored) {
  showMsg(restored ? `Atención: al añadir faltaban ${restored} títulos en la biblioteca y se han vuelto a guardar.` : '', 'info');
  render(`
    <div class="card center">
      <div class="big">✓</div>
      <p><b>${esc(item.name)}</b> añadido a la biblioteca de <b>${esc(profileName)}</b>.</p>
      <button class="primary" id="close">Cerrar</button>
      <button class="secondary" id="another">Añadir otro</button>
    </div>`);
  document.getElementById('close').onclick = () => { window.close(); setTimeout(() => { current.faId = null; viewHome(); }, 300); };
  document.getElementById('another').onclick = () => { current.faId = null; viewHome(); };
}

function onError(e) {
  console.error(e);
  if (e instanceof NeedLogin) { showMsg(e.message); return viewSettings(); }
  showMsg(e.message || String(e));
  viewHome();
}

// ---------- Arranque ----------
// shared: 'tt…' (IMDb) o 'fa:NNNN' (FilmAffinity)
function start(shared) {
  if (needsSetup()) return viewSettings('Inicia sesión en Nuvio (solo la primera vez).');
  if (shared?.startsWith('tt')) return handleImdb(shared);
  if (shared?.startsWith('fa:')) return handleFa(shared.slice(3));
  viewHome();
}

document.getElementById('btnSettings').onclick = () => { showMsg(''); viewSettings(); };

(function boot() {
  const p = new URLSearchParams(location.search);
  const shared = [p.get('url'), p.get('text'), p.get('title')];
  const imdb = extractImdbId(...shared);
  const fa = extractFaId(...shared);
  const got = imdb || (fa ? 'fa:' + fa : null);
  if (shared.some(Boolean)) history.replaceState(null, '', location.pathname);
  if (shared.some(Boolean) && !got) showMsg('Lo compartido no es una ficha de IMDb ni de FilmAffinity.');
  if (got && needsSetup()) store.set('pendingFa', got);
  const pending = got || (!needsSetup() && store.get('pendingFa'));
  if (pending && !needsSetup()) store.set('pendingFa', null);
  start(pending || null);
})();

if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
