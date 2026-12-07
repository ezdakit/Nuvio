'use strict';

// ---------------------------------------------------------------------------
// MiNuvio
// App web (PWA) para el móvil con utilidades para una cuenta de Nuvio:
//  · Catálogos: ver los catálogos de la pantalla de inicio de un perfil y abrir
//    cada título en FilmAffinity (o añadirlo a la biblioteca).
//  · Añadir: recibe una ficha de IMDb (o FilmAffinity) compartida desde Android
//    y la añade a la biblioteca de un perfil.
// Todo corre en el móvil: no hay servidor propio.
// Para añadir una sección nueva: entrada en SECTIONS + función de vista.
// ---------------------------------------------------------------------------

const NUVIO = 'https://api.nuvio.tv';
// Clave pública (rol anon) de Nuvio: es la misma que lleva su web/app y solo sirve junto a un login.
const NUVIO_ANON_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJyb2xlIjoiYW5vbiIsImlzcyI6InN1cGFiYXNlIiwiaWF0IjoxNzgxNTIxMzQ2LCJleHAiOjE5MzkyMDEzNDZ9.tmQaj682pwzehpqlgCDMnySOqiUvpgRbrE43T4VJpDI';
// Clave v3 de TMDB (cuenta dedicada a esta app; solo lectura).
const TMDB_KEY = 'fdf822aeb789f3611029caa0ef184493';
const CLIENT_ID = 'minuvio-pwa';
const STORE_KEY = 'minuvio';
const IMG = 'https://image.tmdb.org/t/p/';
const PRIMARY_PROFILE = 1;

// Secciones del menú inferior, en orden.
const SECTIONS = [
  { id: 'catalogos', label: 'Catálogos', icon: '▦', view: () => viewCatalogs() },
  { id: 'anadir', label: 'Añadir', icon: '＋', view: () => viewAdd() },
  { id: 'ajustes', label: 'Ajustes', icon: '⚙', view: () => viewSettings() },
];

// ---------- Estado guardado en el móvil ----------
// Conserva la sesión de versiones anteriores (FA → Nuvio, IMDB2nuvio).
try {
  if (!localStorage.getItem(STORE_KEY)) {
    const old = localStorage.getItem('imdb2nuvio') || localStorage.getItem('fa2nuvio');
    if (old) localStorage.setItem(STORE_KEY, old);
  }
} catch {}
const store = {
  data: (() => { try { return JSON.parse(localStorage.getItem(STORE_KEY)) || {}; } catch { return {}; } })(),
  get(k) { return this.data[k]; },
  set(k, v) { this.data[k] = v; try { localStorage.setItem(STORE_KEY, JSON.stringify(this.data)); } catch {} },
};
// Perfil por defecto (se cambia solo en Ajustes) y perfil que se está viendo en
// Catálogos (selector de la cabecera; solo dura mientras la app está abierta).
if (store.get('defaultProfile') == null && store.get('profile') != null) store.set('defaultProfile', store.get('profile'));
const defaultProfile = () => store.get('defaultProfile') ?? PRIMARY_PROFILE;
let viewProfile = defaultProfile();
if (!store.get('map')) store.set('map', {});       // ID FilmAffinity → ficha TMDB elegida
if (!store.get('faLinks')) store.set('faLinks', {}); // ID IMDb → ID FilmAffinity (de Wikidata)

// ---------- Utilidades de interfaz ----------
const $view = document.getElementById('view');
const $msg = document.getElementById('msg');
const $tabs = document.getElementById('tabs');
const $sheet = document.getElementById('sheet');
const $profileSel = document.getElementById('profileSel');
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
function showMsg(text, kind = 'err') { $msg.innerHTML = text ? `<div class="msg ${kind}">${esc(text)}</div>` : ''; }
function render(html) { $view.innerHTML = html; window.scrollTo(0, 0); }
function loading(text) { render(`<div class="spinner"></div><p class="center muted">${esc(text || 'Cargando…')}</p>`); }
const typeLabel = t => (t === 'movie' ? 'Película' : 'Serie');
const yearOf = s => (String(s || '').match(/\d{4}/) || [''])[0];

// ---------- Navegación ----------
let activeSection = null;
function drawTabs() {
  $tabs.innerHTML = SECTIONS.map(s =>
    `<a href="#/${s.id}" class="${s.id === activeSection ? 'active' : ''}"><span class="ic">${s.icon}</span>${esc(s.label)}</a>`).join('');
}
function setSection(id) { activeSection = id; drawTabs(); }
function go(hash) { if (location.hash === hash) route(); else location.hash = hash; }
function route() {
  closeSheet();
  showMsg('');
  if (needsSetup()) { setSection('ajustes'); return viewSettings('Inicia sesión en Nuvio (solo la primera vez).'); }
  const [, sec, arg] = (location.hash || '').split('/');
  const s = SECTIONS.find(x => x.id === sec) || SECTIONS[0];
  setSection(s.id);
  if (s.id === 'catalogos' && arg !== undefined) return viewCatalog(decodeURIComponent(arg));
  s.view();
}
window.addEventListener('hashchange', route);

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
class NeedLogin extends Error { constructor() { super('Tienes que volver a iniciar sesión en Nuvio.'); } }
function nuvioHeaders(tok) {
  const h = { apikey: NUVIO_ANON_KEY, 'Content-Type': 'application/json' };
  if (tok) h.Authorization = 'Bearer ' + tok;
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
let refreshing = null;
async function token() {
  const s = store.get('session');
  if (!s) throw new NeedLogin();
  if (Date.now() < s.expires_at - 60000) return s.access_token;
  // Una sola renovación aunque haya varias llamadas a la vez.
  refreshing ??= (async () => {
    const r = await fetch(`${NUVIO}/auth/v1/token?grant_type=refresh_token`, {
      method: 'POST', headers: nuvioHeaders(), body: JSON.stringify({ refresh_token: s.refresh_token }),
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || !j.access_token) { store.set('session', null); throw new NeedLogin(); }
    saveSession(j);
    return j.access_token;
  })().finally(() => { refreshing = null; });
  return refreshing;
}
async function nuvioFetch(path, init = {}) {
  const r = await fetch(`${NUVIO}/rest/v1/${path}`, { ...init, headers: nuvioHeaders(await token()) });
  const txt = await r.text();
  if (r.status === 401) { store.set('session', null); throw new NeedLogin(); }
  if (!r.ok) throw new Error(`Nuvio respondió ${r.status}: ${txt.slice(0, 200)}`);
  return txt ? JSON.parse(txt) : null;
}
const rpc = (name, args = {}) => nuvioFetch(`rpc/${name}`, { method: 'POST', body: JSON.stringify(args) });
const table = query => nuvioFetch(query);

async function loadProfiles() {
  let profiles;
  try {
    const rows = await table('profiles?select=profile_index,name,avatar_color_hex,uses_primary_addons&order=profile_index');
    profiles = rows.map(p => ({ index: p.profile_index, name: p.name, color: p.avatar_color_hex, usesPrimaryAddons: !!p.uses_primary_addons }));
  } catch (e) {
    if (e instanceof NeedLogin) throw e;
    const list = await rpc('sync_pull_profiles');
    profiles = (list || []).map(p => ({ index: p.profile_index, name: p.name, color: p.avatar_color_hex, usesPrimaryAddons: !!p.uses_primary_addons }))
      .sort((a, b) => a.index - b.index);
  }
  store.set('profiles', profiles);
  const first = profiles[0]?.index ?? PRIMARY_PROFILE;
  if (!profiles.some(p => p.index === defaultProfile())) store.set('defaultProfile', first);
  if (!profiles.some(p => p.index === viewProfile)) viewProfile = defaultProfile();
  return profiles;
}
const profileName = idx => (store.get('profiles') || []).find(p => p.index === idx)?.name || `Perfil ${idx}`;
const pullLibrary = profile => rpc('sync_pull_library', { p_profile_id: profile }).then(l => l || []);

// Selector de perfil de la cabecera (lo usan Catálogos y Añadir).
function showProfileSelector(onChange) {
  const profiles = store.get('profiles') || [];
  if (!profiles.length) { $profileSel.classList.add('hidden'); return; }
  $profileSel.innerHTML = profiles.map(p => `<option value="${p.index}" ${p.index === viewProfile ? 'selected' : ''}>${esc(p.name)}</option>`).join('');
  $profileSel.classList.remove('hidden');
  $profileSel.onchange = () => { viewProfile = Number($profileSel.value); onChange?.(); };
}
function hideProfileSelector() { $profileSel.classList.add('hidden'); $profileSel.onchange = null; }

// ---------- TMDB ----------
async function tmdb(path, params = {}) {
  const u = new URL(`https://api.themoviedb.org/3/${path}`);
  u.searchParams.set('language', 'es-ES');
  u.searchParams.set('api_key', TMDB_KEY);
  for (const [k, v] of Object.entries(params)) u.searchParams.set(k, v);
  const r = await fetch(u);
  if (r.status === 401) throw new Error('TMDB ha rechazado la clave de la app.');
  if (!r.ok) throw new Error(`TMDB respondió ${r.status}.`);
  return r.json();
}
// Ficha de TMDB a partir de un ID de IMDb.
async function refFromImdb(imdbId) {
  const f = await tmdb(`find/${imdbId}`, { external_source: 'imdb_id' });
  if (f.movie_results?.[0]) return { type: 'movie', id: String(f.movie_results[0].id) };
  if (f.tv_results?.[0]) return { type: 'tv', id: String(f.tv_results[0].id) };
  const ep = f.tv_episode_results?.[0] || f.tv_season_results?.[0]; // episodio → su serie
  if (ep?.show_id) return { type: 'tv', id: String(ep.show_id) };
  return null;
}

// ---------- Wikidata ----------
async function sparql(q) {
  const r = await fetch('https://query.wikidata.org/sparql?format=json&query=' + encodeURIComponent(q), {
    headers: { Accept: 'application/sparql-results+json' },
  });
  if (!r.ok) return null;
  return (await r.json()).results.bindings[0] || null;
}
// ID de FilmAffinity → ficha de TMDB
async function wikidataLookup(faId) {
  const b = await sparql(`SELECT ?imdb ?tm ?tt WHERE { ?i wdt:P480 "${faId}". OPTIONAL{?i wdt:P345 ?imdb} OPTIONAL{?i wdt:P4947 ?tm} OPTIONAL{?i wdt:P4983 ?tt} } LIMIT 1`);
  if (!b) return null;
  if (b.tm) return { type: 'movie', id: b.tm.value };
  if (b.tt) return { type: 'tv', id: b.tt.value };
  if (b.imdb) return refFromImdb(b.imdb.value);
  return null;
}
// ID de IMDb → ID de FilmAffinity (null si Wikidata no lo tiene)
async function faIdFromImdb(imdbId) {
  const cache = store.get('faLinks');
  if (imdbId in cache) return cache[imdbId];
  const b = await sparql(`SELECT ?fa WHERE { ?i wdt:P345 "${imdbId}"; wdt:P480 ?fa } LIMIT 1`).catch(() => null);
  const fa = b?.fa?.value || null;
  cache[imdbId] = fa; store.set('faLinks', cache);
  return fa;
}

// ---------- Datos de una serie: temporadas, episodios y estado ----------
const SERIES_STATUS = { 'Returning Series': 'En emisión', 'Ended': 'Finalizada', 'Canceled': 'Cancelada', 'In Production': 'En producción', 'Planned': 'Anunciada', 'Pilot': 'Piloto' };
function seriesInfo(d) {
  // Sin especiales (temporada 0) y sin temporadas anunciadas sin episodios.
  const seasons = (d.seasons || []).filter(s => s.season_number > 0 && s.episode_count > 0).length || d.number_of_seasons || 0;
  return { seasons, episodes: d.number_of_episodes || 0, status: SERIES_STATUS[d.status] || d.status || '' };
}
function seriesBadges(si) {
  if (!si) return '';
  const b = [];
  if (si.seasons) b.push(`${si.seasons} ${si.seasons === 1 ? 'temporada' : 'temporadas'}`);
  if (si.episodes) b.push(`${si.episodes} episodios`);
  if (si.status) b.push(si.status);
  return b.map(t => `<span class="badge">${esc(t)}</span>`).join('');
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
  return { item, hasImdb: !!imdb, imdb, originalTitle: d.original_title || d.original_name || item.name, series: type === 'tv' ? seriesInfo(d) : null };
}

// ---------- Enlace a FilmAffinity ----------
// Directo si Wikidata conoce la ficha; si no, búsqueda por el título en español
// (FilmAffinity España usa los títulos de estreno en España y salta directo a
// la ficha cuando solo hay una coincidencia).
const faSearchUrl = title => `https://www.filmaffinity.com/es/search.php?stype=title&stext=${encodeURIComponent(title)}`;
const isLatin = t => !/[^\u0000-\u024F\u1E00-\u1EFF\s\p{P}\p{N}\p{S}]/u.test(t);
async function filmAffinityUrl({ imdb, title }) {
  const fa = imdb ? await faIdFromImdb(imdb) : null;
  if (fa) return { url: `https://www.filmaffinity.com/es/film${fa}.html`, direct: true };
  return { url: faSearchUrl(title), direct: false };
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

// ===========================================================================
// CATÁLOGOS
// ===========================================================================
const addonBase = url => String(url || '').replace(/\/manifest\.json$/i, '').replace(/\/+$/, '');
const manifestCache = new Map();
async function manifestOf(base) {
  if (!manifestCache.has(base)) {
    manifestCache.set(base, fetch(`${base}/manifest.json`).then(r => {
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return r.json();
    }).catch(e => { manifestCache.delete(base); throw e; }));
  }
  return manifestCache.get(base);
}

// Catálogos visibles en la pantalla de inicio del perfil, en el mismo orden que en Nuvio.
let catalogsCache = { profile: null, list: null };
async function profileCatalogs(profile) {
  if (catalogsCache.profile === profile && catalogsCache.list) return catalogsCache.list;
  const prof = (store.get('profiles') || []).find(p => p.index === profile);
  const addonProfile = prof?.usesPrimaryAddons ? PRIMARY_PROFILE : profile;
  const [addons, homeRows] = await Promise.all([
    table(`addons?select=url,name,enabled,sort_order&profile_id=eq.${addonProfile}&order=sort_order`),
    table(`home_catalog_settings?select=profile_id,settings_json&platform=eq.home_catalog_shared&profile_id=in.(${[...new Set([profile, PRIMARY_PROFILE])].join(',')})`),
  ]);
  const home = (homeRows.find(r => r.profile_id === profile) || homeRows.find(r => r.profile_id === PRIMARY_PROFILE))?.settings_json;

  // Manifest de cada addon activo → su id y sus catálogos.
  const byId = new Map();
  const failed = [];
  await Promise.all(addons.filter(a => a.enabled !== false).map(async a => {
    const base = addonBase(a.url);
    try {
      const m = await manifestOf(base);
      if (m?.id) byId.set(m.id, { base, manifest: m, name: a.name || m.name });
    } catch { failed.push(a.name || base); }
  }));

  const usable = c => !(c.extra || []).some(e => e.isRequired) && !(c.extraRequired || []).length;
  const canSkip = c => (c.extra || []).some(e => e.name === 'skip') || (c.extraSupported || []).includes('skip');
  const list = [];
  let missing = 0;
  const items = (home?.items || []).filter(i => !i.is_collection && i.enabled !== false).sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
  if (items.length) {
    for (const it of items) {
      const ad = byId.get(it.addon_id);
      const def = ad?.manifest.catalogs?.find(c => c.type === it.type && c.id === it.catalog_id);
      if (!ad) missing++;
      if (!ad || !def || !usable(def)) continue;
      list.push({ base: ad.base, addon: ad.name, type: def.type, id: def.id, title: it.custom_title || def.name || def.id, skip: canSkip(def) });
    }
  } else {
    // Sin ajustes de inicio: todos los catálogos de los addons.
    for (const ad of byId.values()) for (const def of ad.manifest.catalogs || []) {
      if (usable(def)) list.push({ base: ad.base, addon: ad.name, type: def.type, id: def.id, title: def.name || def.id, skip: canSkip(def) });
    }
  }
  list.forEach((c, i) => { c.key = String(i); });
  // Solo se avisa de addons ilegibles si falta algún catálogo del inicio.
  catalogsCache = { profile, list, failed: missing || !items.length ? failed : [] };
  return list;
}

async function catalogPage(cat, skip = 0) {
  const extra = skip ? `/skip=${skip}` : '';
  const r = await fetch(`${cat.base}/catalog/${cat.type}/${encodeURIComponent(cat.id)}${extra}.json`);
  if (!r.ok) throw new Error(`El addon respondió ${r.status}.`);
  const j = await r.json();
  return (j.metas || []).map(m => ({ ...m, type: m.type || cat.type }));
}

function posterHtml(m, idx) {
  const img = m.poster ? `<img loading="lazy" src="${esc(m.poster)}" alt="">` : `<div class="ph">${esc(m.name)}</div>`;
  return `<div class="poster" data-i="${idx}">${img}<div class="cap">${esc(m.name)}</div></div>`;
}

let metasOnScreen = [];
function bindPosterClicks(container) {
  container.addEventListener('click', ev => {
    const el = ev.target.closest('.poster[data-i]');
    if (el) openItemSheet(metasOnScreen[Number(el.dataset.i)]);
  });
}

async function viewCatalogs() {
  showProfileSelector(() => { catalogsCache = { profile: null }; viewCatalogs(); });
  const profile = viewProfile;
  loading('Cargando catálogos…');
  let list;
  try { list = await profileCatalogs(profile); } catch (e) { return onError(e); }
  if (activeSection !== 'catalogos' || location.hash.split('/').length > 2) return; // el usuario ya se fue
  metasOnScreen = [];
  const warn = catalogsCache.failed?.length ? `<p class="msg info">No se han podido leer estos addons: ${esc(catalogsCache.failed.join(', '))}.</p>` : '';
  if (!list.length) return render(`${warn}<div class="card"><p class="muted" style="margin:0">El inicio de ${esc(profileName(profile))} no tiene catálogos de addons.</p></div>`);
  render(warn + list.map(c => `
    <section class="row" data-key="${c.key}">
      <div class="row-head"><h3>${esc(c.title)} <span class="muted" style="font-weight:400">· ${c.type === 'movie' ? 'Películas' : 'Series'}</span></h3>
      <a href="#/catalogos/${c.key}">Ver todo</a></div>
      <div class="strip"><div class="spinner small"></div></div>
    </section>`).join(''));
  bindPosterClicks($view);
  await Promise.all(list.map(async c => {
    const $strip = $view.querySelector(`.row[data-key="${c.key}"] .strip`);
    try {
      const metas = (await catalogPage(c)).slice(0, 20);
      if (!$strip?.isConnected) return;
      $strip.innerHTML = metas.length ? metas.map(m => posterHtml(m, metasOnScreen.push(m) - 1)).join('') : '<p class="muted">Vacío</p>';
    } catch (e) { if ($strip) $strip.innerHTML = `<p class="muted">No se ha podido cargar (${esc(e.message)})</p>`; }
  }));
}

async function viewCatalog(key) {
  showProfileSelector(() => { catalogsCache = { profile: null }; go('#/catalogos'); });
  loading('Cargando catálogo…');
  let cat;
  try { cat = (await profileCatalogs(viewProfile)).find(c => c.key === key); } catch (e) { return onError(e); }
  if (!cat) return go('#/catalogos');
  metasOnScreen = [];
  const seen = new Set();
  let skip = 0;
  render(`
    <button class="back" id="back">‹ Catálogos</button>
    <h2 style="margin:0 0 12px;font-size:20px">${esc(cat.title)} <span class="muted" style="font-weight:400">· ${cat.type === 'movie' ? 'Películas' : 'Series'}</span></h2>
    <div class="grid" id="grid"></div>
    <div id="more"></div>`);
  document.getElementById('back').onclick = () => history.length > 1 ? history.back() : go('#/catalogos');
  const $grid = document.getElementById('grid');
  const $more = document.getElementById('more');
  bindPosterClicks($grid);
  const load = async () => {
    $more.innerHTML = '<div class="spinner small"></div>';
    try {
      const metas = await catalogPage(cat, skip);
      const fresh = metas.filter(m => !seen.has(m.id) && seen.add(m.id));
      skip += metas.length;
      $grid.insertAdjacentHTML('beforeend', fresh.map(m => posterHtml(m, metasOnScreen.push(m) - 1)).join(''));
      if (!$grid.children.length) $grid.outerHTML = '<p class="muted">Este catálogo está vacío.</p>';
      $more.innerHTML = cat.skip && fresh.length ? '<button class="secondary" id="loadMore">Cargar más</button>' : '';
      const b = document.getElementById('loadMore');
      if (b) b.onclick = load;
    } catch (e) { $more.innerHTML = `<p class="muted">No se ha podido cargar (${esc(e.message)})</p>`; }
  };
  load();
}

// ---------- Ficha de un título del catálogo (hoja inferior) ----------
function closeSheet() { $sheet.classList.add('hidden'); $sheet.innerHTML = ''; }
$sheet.addEventListener('click', ev => { if (ev.target === $sheet) closeSheet(); });

async function openItemSheet(meta) {
  if (!meta) return;
  const year = yearOf(meta.releaseInfo || meta.year || meta.released);
  $sheet.innerHTML = `
    <div class="panel">
      <div class="sheet-top"><div class="grip"></div><button class="sheet-x" id="x" aria-label="Cerrar">✕</button></div>
      <div class="hero">
        ${meta.poster ? `<img src="${esc(meta.poster)}" alt="">` : ''}
        <div>
          <h2>${esc(meta.name)}</h2>
          <span class="badge">${typeLabel(meta.type)}</span>${year ? `<span class="badge">${esc(year)}</span>` : ''}<span id="extra">${meta.type === 'movie' ? '' : '<span class="badge">…</span>'}</span>
          <p class="muted" id="orig" style="margin:6px 0 0"></p>
        </div>
      </div>
      <p class="overview" id="ov">${esc(meta.description || '')}</p>
      <a class="primary disabled" id="fa" target="_blank" rel="noopener">Buscando en FilmAffinity…</a>
      <a class="secondary hidden" id="faOrig" target="_blank" rel="noopener"></a>
      <div style="display:flex;gap:8px;align-items:center;margin-top:10px">
        <select id="sheetProfile" style="flex:1" aria-label="Perfil">${(store.get('profiles') || []).map(p => `<option value="${p.index}" ${p.index === defaultProfile() ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}</select>
        <button class="secondary" id="add" disabled style="flex:2;margin:0">Añadir a la biblioteca</button>
      </div>
      <p class="muted center" id="libStatus" style="margin:8px 0 0"></p>
      <button class="close-btn" id="close">Cerrar</button>
    </div>`;
  $sheet.classList.remove('hidden');
  document.getElementById('close').onclick = closeSheet;
  document.getElementById('x').onclick = closeSheet;
  const $fa = document.getElementById('fa');
  const $add = document.getElementById('add');

  // Identificar el título: ID de IMDb o de TMDB del catálogo.
  const id = String(meta.imdb_id || meta.id || '');
  const imdbFromId = (id.match(/^(tt\d+)/) || [])[1] || null;
  const tmdbFromId = (id.match(/^tmdb:(\d+)/) || [])[1] || null;
  let ref = null, info = null;
  try {
    ref = imdbFromId ? await refFromImdb(imdbFromId) : tmdbFromId ? { type: meta.type === 'movie' ? 'movie' : 'tv', id: tmdbFromId } : null;
    if (ref) info = await buildItem(ref);
  } catch { /* sin TMDB: se usa lo que trae el catálogo */ }
  if (!info && document.getElementById('extra')) document.getElementById('extra').innerHTML = '';
  if (!$sheet.contains($fa)) return; // la hoja se cerró o cambió

  const imdb = info?.imdb || imdbFromId;
  const title = info?.item.name || meta.name;          // título en español
  const original = info?.originalTitle;
  if (info) {
    if (info.originalTitle && info.originalTitle !== meta.name) document.getElementById('orig').textContent = info.originalTitle;
    document.getElementById('extra').innerHTML = seriesBadges(info.series);
    if (!meta.description && info.item.description) document.getElementById('ov').textContent = info.item.description;
  }
  try {
    const { url, direct } = await filmAffinityUrl({ imdb, title });
    if (!$sheet.contains($fa)) return;
    $fa.href = url;
    $fa.textContent = direct ? 'Abrir en FilmAffinity' : 'Buscar en FilmAffinity';
    $fa.classList.remove('disabled');
    // Segunda opción: título original, si es distinto y en alfabeto latino.
    if (!direct && original && original.toLowerCase() !== title.toLowerCase() && isLatin(original)) {
      const $o = document.getElementById('faOrig');
      $o.href = faSearchUrl(original);
      $o.textContent = `Buscar «${original}» en FilmAffinity`;
      $o.classList.remove('hidden');
    }
  } catch { $fa.textContent = 'FilmAffinity no disponible'; }
  // Añadir a la biblioteca sin salir de la ficha (el catálogo sigue debajo).
  const $prof = document.getElementById('sheetProfile');
  const $st = document.getElementById('libStatus');
  if (!info) { $add.textContent = 'No se puede añadir (sin ficha en TMDB)'; $prof.disabled = true; return; }
  const check = async () => {
    $add.disabled = true; $st.textContent = 'Comprobando la biblioteca…';
    try {
      const lib = await pullLibrary(Number($prof.value));
      if (!$sheet.contains($add)) return;
      const there = lib.some(x => x.content_id === info.item.content_id);
      $st.textContent = there ? `✓ Ya está en la biblioteca de ${profileName(Number($prof.value))}.` : '';
      $add.disabled = there;
    } catch (e) { $st.textContent = e.message; if (e instanceof NeedLogin) onError(e); }
  };
  $prof.onchange = check;
  $add.onclick = async () => {
    const profile = Number($prof.value);
    $add.disabled = true; $prof.disabled = true; $st.textContent = 'Añadiendo…';
    try {
      const res = await addToLibrary(profile, { ...info.item, added_at: Date.now() });
      $st.textContent = `✓ Añadido a la biblioteca de ${profileName(profile)}.` +
        (res.restored ? ` (Faltaban ${res.restored} títulos y se han vuelto a guardar.)` : '');
    } catch (e) {
      $st.textContent = e.message; $add.disabled = false;
      if (e instanceof NeedLogin) onError(e);
    } finally { $prof.disabled = false; }
  };
  check();
}

// ===========================================================================
// AÑADIR (enlaces compartidos de IMDb / FilmAffinity, búsqueda)
// ===========================================================================
let current = { faId: null };

function viewAdd() {
  hideProfileSelector();
  render(`
    <div class="card">
      <p style="margin-top:0">En la ficha de IMDb, comparte la página desde el <b>menú del navegador</b> (⋮ → Compartir) y elige <b>MiNuvio</b>.</p>
      <p class="muted">El icono de compartir de la propia web de IMDb solo ofrece redes sociales.</p>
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
  setSection('anadir'); hideProfileSelector();
  current.faId = null;
  loading('Buscando la ficha…');
  try {
    const ref = await refFromImdb(imdbId);
    if (ref) return viewConfirm(ref);
    showMsg(`TMDB no conoce ${imdbId}. Búscalo por título:`, 'info');
    viewSearch('');
  } catch (e) { onError(e); }
}

async function handleFa(faId) {
  setSection('anadir'); hideProfileSelector();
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
  document.getElementById('back').onclick = () => { showMsg(''); current.faId = null; go('#/anadir'); };
  $q.focus();
  if (q) search();
}

async function viewConfirm(ref) {
  hideProfileSelector();
  loading('Preparando la ficha…');
  let built;
  try { built = await buildItem(ref); } catch (e) { return onError(e); }
  const { item, hasImdb, series } = built;
  const profiles = store.get('profiles') || [];
  render(`
    <div class="card">
      <div class="hero">
        <img src="${esc(item.poster || '')}" alt="">
        <div>
          <h2>${esc(item.name)}</h2>
          <span class="badge">${typeLabel(ref.type)}</span>${item.release_info ? `<span class="badge">${esc(item.release_info)}</span>` : ''}${seriesBadges(series)}
          ${item.genres?.length ? `<p class="muted" style="margin:8px 0 0">${esc(item.genres.join(', '))}</p>` : ''}
        </div>
      </div>
      ${item.description ? `<p class="overview">${esc(item.description)}</p>` : ''}
      ${hasImdb ? '' : '<p class="msg info">Este título no tiene ID de IMDb; se guardará con su ID de TMDB y puede que Nuvio lo muestre peor.</p>'}
      <label>Perfil</label>
      <select id="profile">${profiles.map(p => `<option value="${p.index}" ${p.index === defaultProfile() ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}</select>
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
      $status.textContent = there ? `Ya está en la biblioteca de ${profileName(Number($p.value))}.` : '';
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
      viewDone(item, profileName(profile), res.restored);
    } catch (e) { onError(e); }
  };
  document.getElementById('other').onclick = () => viewSearch(item.name);
  check();
}

function viewDone(item, name, restored) {
  showMsg(restored ? `Atención: al añadir faltaban ${restored} títulos en la biblioteca y se han vuelto a guardar.` : '', 'info');
  render(`
    <div class="card center">
      <div class="big">✓</div>
      <p><b>${esc(item.name)}</b> añadido a la biblioteca de <b>${esc(name)}</b>.</p>
      <button class="primary" id="close">Cerrar</button>
      <button class="secondary" id="another">Añadir otro</button>
    </div>`);
  document.getElementById('close').onclick = () => { window.close(); setTimeout(() => { current.faId = null; go('#/anadir'); }, 300); };
  document.getElementById('another').onclick = () => { current.faId = null; go('#/anadir'); };
}

// ===========================================================================
// AJUSTES
// ===========================================================================
function needsSetup() { return !store.get('session'); }

function viewSettings(note) {
  hideProfileSelector();
  const profiles = store.get('profiles') || [];
  const logged = !!store.get('session');
  render(`
    <div class="card">
      ${note ? `<p class="muted" style="margin-top:0">${esc(note)}</p>` : ''}
      <label>Email de Nuvio</label>
      <input id="email" type="email" autocomplete="username" value="${esc(store.get('email') || '')}">
      <label>Contraseña ${logged ? '(solo para volver a entrar)' : ''}</label>
      <input id="password" type="password" autocomplete="current-password" placeholder="${logged ? 'Sesión iniciada' : ''}">
      <p class="muted">La contraseña no se guarda: solo se usa para iniciar sesión.</p>
      <button class="primary" id="save">${logged ? 'Guardar' : 'Iniciar sesión'}</button>
    </div>
    ${profiles.length ? `
    <div class="card">
      <label style="margin-top:0">Perfil por defecto</label>
      <select id="defProfile">${profiles.map(p => `<option value="${p.index}" ${p.index === defaultProfile() ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}</select>
      <button class="secondary" id="reload">Recargar perfiles y catálogos</button>
    </div>` : ''}
    ${logged ? `<button class="secondary" id="logout">Cerrar sesión de Nuvio</button>` : ''}`);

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
      catalogsCache = { profile: null };
      const pending = store.get('pending'); store.set('pending', null);
      if (pending) return openShared(pending);
      showMsg('Ajustes guardados.', 'ok');
      go('#/catalogos');
    } catch (e) { showMsg(e.message); viewSettings(); }
  };
  const sel = document.getElementById('defProfile');
  if (sel) sel.onchange = () => { store.set('defaultProfile', Number(sel.value)); showMsg(`Perfil por defecto: ${profileName(Number(sel.value))}.`, 'ok'); };
  const rl = document.getElementById('reload');
  if (rl) rl.onclick = async () => {
    try { manifestCache.clear(); catalogsCache = { profile: null }; await loadProfiles(); showMsg('Perfiles y catálogos recargados.', 'ok'); viewSettings(); }
    catch (e) { onError(e); }
  };
  const lo = document.getElementById('logout');
  if (lo) lo.onclick = () => { store.set('session', null); showMsg('Sesión cerrada.', 'ok'); viewSettings(); };
}

// ---------- Errores ----------
function onError(e) {
  console.error(e);
  if (e instanceof NeedLogin) { showMsg(e.message); setSection('ajustes'); return viewSettings(); }
  showMsg(e.message || String(e));
  if (activeSection === 'anadir') viewAdd();
  else if (activeSection === 'catalogos') render('');
}

// ---------- Arranque ----------
// shared: 'tt…' (IMDb) o 'fa:NNNN' (FilmAffinity)
function openShared(shared) {
  if (shared.startsWith('tt')) return handleImdb(shared);
  if (shared.startsWith('fa:')) return handleFa(shared.slice(3));
}

(async function boot() {
  const p = new URLSearchParams(location.search);
  const shared = [p.get('url'), p.get('text'), p.get('title')];
  const imdb = extractImdbId(...shared);
  const fa = extractFaId(...shared);
  const got = imdb || (fa ? 'fa:' + fa : null);
  if (shared.some(Boolean)) history.replaceState(null, '', location.pathname + location.hash);
  if (shared.some(Boolean) && !got) showMsg('Lo compartido no es una ficha de IMDb ni de FilmAffinity.');
  // Versiones anteriores guardaban aquí lo compartido antes del login.
  const legacy = store.get('pendingFa'); if (legacy) { store.set('pending', legacy); store.set('pendingFa', null); }

  if (needsSetup()) { if (got) store.set('pending', got); return route(); }
  // Perfiles: versión antigua sin "usa addons principales" → recargar.
  if (!(store.get('profiles') || []).every(x => 'usesPrimaryAddons' in x)) { try { await loadProfiles(); } catch (e) { return onError(e); } }
  if (got) { setSection('anadir'); return openShared(got); }
  route();
})();

if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
