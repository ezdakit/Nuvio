'use strict';

// ---------------------------------------------------------------------------
// MiNuvio · App web (PWA) para el móvil con utilidades para una cuenta de Nuvio.
// Pestañas: Catálogos, Biblioteca, Historial, Debrid (debrid.js) y Añadir; Ajustes, en la cabecera (ver SECTIONS).
// Todo trabaja sobre un único "perfil activo", que solo se cambia en Ajustes.
// Todo corre en el móvil: no hay servidor propio (Nuvio, TMDB y Wikidata se
// consultan directamente desde el navegador).
//
// Navegación: las pestañas y "Ver todas" usan la dirección (#/…). Todo lo que se
// abre encima (ficha, recomendaciones, avisos, buscador) es una "capa" con su paso
// en el historial, para que el botón atrás de Android la cierre (pushLayer/backLayer).
// Para añadir una sección nueva: entrada en SECTIONS + su función de vista.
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

// Iconos del menú: dibujados (SVG) para que todos tengan el mismo tamaño y grosor.
const svg = d => `<svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
const ICONS = {
  catalogos: svg('<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/>'),
  biblioteca: svg('<path d="M12 3.5l2.6 5.3 5.9.9-4.3 4.1 1 5.8L12 16.9l-5.2 2.7 1-5.8-4.3-4.1 5.9-.9z"/>'),
  historial: svg('<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>'),
  debrid: svg('<path d="M7 18a4.5 4.5 0 0 1-.9-8.9A6 6 0 0 1 17.7 8 4 4 0 0 1 17 18"/><path d="M12 11v8M9 16l3 3 3-3"/>'),
  anadir: svg('<path d="M12 5v14M5 12h14"/>'),
  ajustes: svg('<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/>'),
};

// Secciones del menú inferior, en orden.
const SECTIONS = [
  { id: 'catalogos', label: 'Catálogos', icon: ICONS.catalogos, view: () => viewCatalogs() },
  { id: 'biblioteca', label: 'Biblioteca', icon: ICONS.biblioteca, view: () => viewLibrary() },
  { id: 'historial', label: 'Historial', icon: ICONS.historial, view: () => viewHistory() },
  { id: 'debrid', label: 'Debrid', icon: ICONS.debrid, view: () => viewDebrid() },
  { id: 'anadir', label: 'Añadir', icon: ICONS.anadir, view: () => viewAdd() },
  { id: 'ajustes', label: 'Ajustes', icon: ICONS.ajustes, view: () => viewSettings(), tab: false }, // en la cabecera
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
// Perfil activo: uno solo para toda la app. Se elige al iniciar sesión y solo
// se cambia en Ajustes; en el resto de pantallas se muestra pero no se edita.
if (store.get('activeProfile') == null && store.get('defaultProfile') != null) store.set('activeProfile', store.get('defaultProfile'));
const activeProfile = () => store.get('activeProfile');
function setActiveProfile(idx) {
  store.set('activeProfile', idx);
  clearCaches();
  drawProfileChip();
}
// Datos guardados mientras la app está abierta (se vacían al cambiar de perfil o recargar).
function clearCaches() {
  catalogsCache = { profile: null };
  libraryCache = { profile: null };
  rowsCache.clear();
  recsCache = { key: null, list: null };
}
if (!store.get('map')) store.set('map', {});       // ID FilmAffinity → ficha TMDB elegida
if (!store.get('faLinks')) store.set('faLinks', {}); // ID IMDb → ID FilmAffinity (de Wikidata)

// ---------- Utilidades de interfaz ----------
const $view = document.getElementById('view');
const $msg = document.getElementById('msg');
const $tabs = document.getElementById('tabs');
const $sheet = document.getElementById('sheet');
const $profileChip = document.getElementById('profileChip');
document.getElementById('gear').innerHTML = ICONS.ajustes;
// El indicador de perfil y el engranaje llevan a Ajustes (donde se cambia el perfil).
$profileChip.onclick = () => go('#/ajustes');
document.getElementById('gear').onclick = () => go('#/ajustes');
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
function showMsg(text, kind = 'err') { $msg.innerHTML = text ? `<div class="msg ${kind}">${esc(text)}</div>` : ''; }
function render(html) { $view.innerHTML = html; window.scrollTo(0, 0); }
// Al volver atrás a una pantalla, recupera la posición en la que estaba.
let pendingScroll = null;
function restoreScroll() { if (pendingScroll != null) { window.scrollTo(0, pendingScroll); pendingScroll = null; } }
// Imagen vacía para huecos sin póster (evita el icono de imagen rota).
const BLANK = 'data:image/gif;base64,R0lGODlhAQABAAAAACw=';
function loading(text) { render(`<div class="spinner"></div><p class="center muted">${esc(text || 'Cargando…')}</p>`); }
const typeLabel = t => (t === 'movie' ? 'Película' : 'Serie');
const yearOf = s => (String(s || '').match(/\d{4}/) || [''])[0];

// ---------- Navegación ----------
// Capas: cada una guarda la función que restaura lo que había debajo.
const layers = [];
let navBack = false;          // la última navegación fue "atrás" (para recuperar la posición)
const scrollMemo = {};        // posición de cada pantalla (#/…)
let curHash = null;
let visited = 0;
// "‹ Volver" de las pantallas "Ver todas": atrás si se llegó desde la app; si no, a la pestaña.
function goBackTo(hash) { if (visited > 1) history.back(); else go(hash); }
function pushLayer(restore) {
  layers.push(restore);
  history.pushState({ depth: layers.length }, '');
}
// Cerrar la capa de arriba (equivale al botón atrás).
function backLayer() { if (layers.length) history.back(); }
// Cerrar varias capas de golpe (p. ej. la ficha entera con sus recomendaciones).
function closeLayersTo(depth) { const n = layers.length - depth; if (n > 0) history.go(-n); }
// Sustituir la capa de arriba sin tocar el historial (p. ej. pasar de la ficha al buscador).
function replaceTopLayer(restore) { if (layers.length) layers[layers.length - 1] = restore; }
window.addEventListener('popstate', ev => {
  const target = Math.min(ev.state?.depth || 0, layers.length);
  if (target < layers.length) {
    // Se cierran todas las capas por encima de "target"; basta con restaurar la más baja.
    const closing = layers.splice(target);
    closing[0]();
  } else navBack = true; // atrás entre pantallas: lo gestiona route() por el cambio de dirección
});
let activeSection = null;
function drawTabs() {
  document.getElementById('gear')?.classList.toggle('active', activeSection === 'ajustes');
  $tabs.innerHTML = SECTIONS.filter(s => s.tab !== false).map(s =>
    `<a href="#/${s.id}" class="${s.id === activeSection ? 'active' : ''}"><span class="ic">${s.icon}${s.id === 'debrid' ? debridBadge() : ''}</span>${esc(s.label)}</a>`).join('');
}
// Nº de cacheos terminados sin ver (Debrid).
function debridBadge() {
  const n = typeof adKey === 'function' && adKey() ? adPending().length : 0;
  return n ? `<span class="tab-badge">${n > 9 ? '9+' : n}</span>` : '';
}
function setSection(id) { activeSection = id; drawTabs(); }
function go(hash) { if (location.hash === hash) route(); else location.hash = hash; }
function route() {
  // Posición de la pantalla que se deja y, si se vuelve atrás, la de la que se recupera.
  if (curHash) scrollMemo[curHash] = window.scrollY;
  curHash = location.hash || '#/catalogos';
  pendingScroll = navBack ? scrollMemo[curHash] ?? null : null;
  navBack = false;
  layers.length = 0; // las capas de la pantalla anterior ya no aplican
  visited++;
  hideSheet();
  showMsg('');
  drawProfileChip();
  if (!store.get('session')) { setSection('ajustes'); return viewSettings('Inicia sesión en Nuvio (solo la primera vez).'); }
  if (!profileIsValid()) { setSection('ajustes'); return viewChooseProfile(); }
  const [, sec, arg] = (location.hash || '').split('/');
  const s = SECTIONS.find(x => x.id === sec) || SECTIONS[0];
  setSection(s.id);
  if (s.id === 'catalogos' && arg !== undefined) return viewCatalog(decodeURIComponent(arg));
  if (s.id === 'biblioteca' && arg) return viewLibraryAll(arg === 'peliculas' ? 'movie' : 'series');
  if (s.id === 'historial' && arg === 'series') return viewRecsAll('series');
  if (s.id === 'historial' && arg === 'peliculas') return viewRecsAll('movie');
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
// Servicios cuyos enlaces se pueden pegar o compartir (los logos son el favicon de cada web).
const SERVICES = [
  { id: 'imdb', name: 'IMDb', url: 'https://m.imdb.com/', domain: 'imdb.com' },
  { id: 'tmdb', name: 'TMDB', url: 'https://www.themoviedb.org/', domain: 'themoviedb.org' },
  { id: 'filmaffinity', name: 'FilmAffinity', url: 'https://www.filmaffinity.com/es/', domain: 'filmaffinity.com' },
  { id: 'trakt', name: 'Trakt', url: 'https://trakt.tv/', domain: 'trakt.tv' },
  { id: 'letterboxd', name: 'Letterboxd', url: 'https://letterboxd.com/', domain: 'letterboxd.com' },
  { id: 'justwatch', name: 'JustWatch', url: 'https://www.justwatch.com/es', domain: 'justwatch.com' },
];
// Mejor enlace posible a la ficha en cada servicio, según los datos que se tengan.
function serviceUrl(id, { title = '', original, type = 'movie', imdb, tmdb } = {}) {
  const q = encodeURIComponent(title);
  const latinOrig = original && isLatin(original) ? original : title;
  switch (id) {
    case 'imdb': return imdb ? `https://www.imdb.com/title/${imdb}/` : `https://www.imdb.com/find/?q=${encodeURIComponent(latinOrig)}`;
    case 'tmdb': return tmdb ? `https://www.themoviedb.org/${type === 'movie' ? 'movie' : 'tv'}/${tmdb}` : `https://www.themoviedb.org/search?query=${q}`;
    case 'filmaffinity': return faSearchUrl(title);
    case 'trakt': return `https://app.trakt.tv/search?q=${encodeURIComponent(imdb || latinOrig)}`;
    case 'letterboxd':
      if (type === 'movie' && imdb) return `https://letterboxd.com/imdb/${imdb}/`;
      if (type === 'movie' && tmdb) return `https://letterboxd.com/tmdb/${tmdb}/`;
      return `https://letterboxd.com/search/${encodeURIComponent(latinOrig)}/`;
    // Página de búsqueda con el título en español. Si el título no sale entre los resultados
    // (ordena por popularidad), al tocar su lupa las sugerencias lo muestran el primero.
    case 'justwatch': return `https://www.justwatch.com/es/buscar?q=${q}`;
  }
  return '#';
}
const favicon = domain => `https://www.google.com/s2/favicons?domain=${domain}&sz=64`;

// Lee un enlace (o el texto compartido) y dice qué ficha es.
//  {src:'imdb', imdb} · {src:'tmdb', ref} · {src:'fa', faId} · {src:'slug', type, query, year, service}
function parseLink(text) {
  const t = String(text || '');
  const imdb = extractImdbId(t);
  if (imdb) return { src: 'imdb', imdb };
  let m = t.match(/themoviedb\.org\/(?:[a-z]{2}(?:-[A-Z]{2})?\/)?(movie|tv)\/(\d+)/i);
  if (m) return { src: 'tmdb', ref: { type: m[1].toLowerCase(), id: m[2] } };
  m = t.match(/^\s*fa:(\d+)\s*$/) || t.match(/filmaffinity\.com\/[a-z]{2}\/film(\d+)\.html/i);
  if (m) return { src: 'fa', faId: m[1] };
  m = t.match(/trakt\.tv\/(movies|shows)\/([a-z0-9-]+)/i);
  if (m) return { src: 'slug', service: 'Trakt', type: m[1].toLowerCase() === 'movies' ? 'movie' : 'tv', ...slugToQuery(m[2]) };
  m = t.match(/letterboxd\.com\/(?:[^/\s]+\/)?film\/([a-z0-9-]+)/i);
  if (m) return { src: 'slug', service: 'Letterboxd', type: 'movie', ...slugToQuery(m[1]) };
  m = t.match(/justwatch\.com\/[a-z]{2}\/(pelicula|movie|film|serie|tv-show|tv-series)\/([a-z0-9-]+)/i);
  if (m) return { src: 'slug', service: 'JustWatch', type: /^(pelicula|movie|film)$/i.test(m[1]) ? 'movie' : 'tv', ...slugToQuery(m[2]) };
  // Enlaces cortos de Letterboxd (boxd.it): no llevan el título; se usa el texto compartido si lo trae.
  if (/boxd\.it\//i.test(t)) {
    const rest = t.replace(/https?:\/\/\S+/g, '').replace(/on Letterboxd|en Letterboxd|Letterboxd/gi, '').replace(/[“”"«»]/g, '').trim();
    return { src: 'slug', service: 'Letterboxd', type: 'movie', query: rest.replace(/\(\d{4}\)/, '').trim(), year: (rest.match(/\((\d{4})\)/) || [])[1] || null, short: true };
  }
  return null;
}
// "the-running-man-2025" → { query: "the running man", year: "2025" }
function slugToQuery(slug) {
  const parts = slug.split('-').filter(Boolean);
  let year = null;
  if (parts.length > 1 && /^(19|20)\d{2}$/.test(parts[parts.length - 1])) year = parts.pop();
  return { query: parts.join(' '), year };
}
const norm = s => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();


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
    // Solo se da la sesión por cerrada si Nuvio la rechaza (no por un corte de red o un fallo del servidor).
    if (r.status === 400 || r.status === 401 || r.status === 403) { store.set('session', null); throw new NeedLogin(); }
    if (!r.ok || !j.access_token) throw new Error(`No se ha podido renovar la sesión (Nuvio respondió ${r.status}). Inténtalo de nuevo.`);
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
  // Si el perfil activo ya no existe, se pedirá elegir otro.
  if (!profiles.some(p => p.index === activeProfile())) store.set('activeProfile', null);
  drawProfileChip();
  return profiles;
}
const profileName = idx => (store.get('profiles') || []).find(p => p.index === idx)?.name || `Perfil ${idx}`;
const pullLibrary = profile => rpc('sync_pull_library', { p_profile_id: profile }).then(l => l || []);

const profileIsValid = () => (store.get('profiles') || []).some(p => p.index === activeProfile());
// Perfil activo en la cabecera: solo informativo (se cambia en Ajustes).
function drawProfileChip() {
  const ok = store.get('session') && profileIsValid();
  $profileChip.textContent = ok ? profileName(activeProfile()) : '';
  $profileChip.classList.toggle('hidden', !ok);
}

// ---------- TMDB ----------
const tmdbMemo = new Map();
async function tmdb(path, params = {}) {
  const u = new URL(`https://api.themoviedb.org/3/${path}`);
  u.searchParams.set('language', 'es-ES');
  u.searchParams.set('api_key', TMDB_KEY);
  for (const [k, v] of Object.entries(params)) u.searchParams.set(k, v);
  const key = u.toString();
  if (!tmdbMemo.has(key)) {
    tmdbMemo.set(key, fetch(u).then(r => {
      if (r.status === 401) throw new Error('TMDB ha rechazado la clave de la app.');
      if (!r.ok) throw new Error(`TMDB respondió ${r.status}.`);
      return r.json();
    }).catch(e => { tmdbMemo.delete(key); throw e; }));
  }
  return tmdbMemo.get(key);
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
  libraryCache = { profile, items: after };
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

// ---------- Quitar de la biblioteca (con red de seguridad) ----------
async function removeFromLibrary(profile, key) {
  const before = await pullLibrary(profile);
  await rpc('sync_delete_library_items', { p_profile_id: profile, p_origin_client_id: CLIENT_ID, p_keys: [key] });
  const after = await pullLibrary(profile);
  libraryCache = { profile, items: after };
  if (after.some(x => x.content_id === key.content_id && x.content_type === key.content_type)) {
    throw new Error('Nuvio no lo ha quitado (sigue en la biblioteca al releerla).');
  }
  // Solo debía desaparecer ese título: si faltara alguno más, se vuelve a guardar.
  const afterIds = new Set(after.map(x => `${x.content_type}|${x.content_id}`));
  const missing = before.filter(x => !(x.content_id === key.content_id && x.content_type === key.content_type) && !afterIds.has(`${x.content_type}|${x.content_id}`));
  if (missing.length) {
    await rpc('sync_push_library_items', { p_profile_id: profile, p_origin_client_id: CLIENT_ID, p_items: missing.map(slim) });
    libraryCache = { profile: null };
    return { restored: missing.length };
  }
  return { restored: 0 };
}

// ===========================================================================
// BIBLIOTECA
// ===========================================================================
let libraryCache = { profile: null };
async function getLibrary(profile, fresh = false) {
  if (!fresh && libraryCache.profile === profile && libraryCache.items) return libraryCache.items;
  const items = await pullLibrary(profile);
  libraryCache = { profile, items };
  return items;
}
const libToMeta = x => ({ lib: x,
  id: x.content_id, type: x.content_type === 'movie' ? 'movie' : 'series', libType: x.content_type,
  name: x.name, poster: x.poster, releaseInfo: x.release_info, description: x.description,
});
const byAdded = (a, b) => (b.added_at || 0) - (a.added_at || 0);
function libraryGroups(items) {
  const sorted = [...items].sort(byAdded);
  return {
    series: sorted.filter(x => x.content_type !== 'movie').map(libToMeta),
    movie: sorted.filter(x => x.content_type === 'movie').map(libToMeta),
  };
}
const LIB_ROWS = [{ type: 'series', title: 'Series', slug: 'series' }, { type: 'movie', title: 'Películas', slug: 'peliculas' }];

async function viewLibrary() {
  const profile = activeProfile();
  loading('Cargando la biblioteca…');
  let items;
  try { items = await getLibrary(profile, true); } catch (e) { return onError(e); }
  if (activeSection !== 'biblioteca' || location.hash.split('/').length > 2) return;
  const groups = libraryGroups(items);
  metasOnScreen = [];
  render(LIB_ROWS.map(r => `
    <section class="row" data-type="${r.type}">
      <h3 class="row-title">${r.title} <span class="muted count">· ${groups[r.type].length}</span>${groups[r.type].length > 20 ? ` <a class="see-all" href="#/biblioteca/${r.slug}">Ver todas ›</a>` : ''}</h3>
      <div class="strip">${groups[r.type].length
        ? groups[r.type].slice(0, 20).map(m => posterHtml(m, metasOnScreen.push(m) - 1)).join('')
        : `<p class="muted">No hay ${r.title.toLowerCase()} en la biblioteca de ${esc(profileName(profile))}.</p>`}</div>
    </section>`).join(''));
  avWatchPosters(); // ¿está cacheado? (debrid-cache.js)
  restoreScroll();
}

async function viewLibraryAll(type) {
  const profile = activeProfile();
  const row = LIB_ROWS.find(r => r.type === type);
  loading('Cargando la biblioteca…');
  let items;
  try { items = await getLibrary(profile); } catch (e) { return onError(e); }
  const list = libraryGroups(items)[type];
  metasOnScreen = [];
  render(`
    <button class="btn btn-secondary btn-sm back" id="back">‹ Biblioteca</button>
    <h2 class="title">${row.title} <span class="muted count">· ${list.length}</span></h2>
    <div class="grid" id="grid">${list.map(m => posterHtml(m, metasOnScreen.push(m) - 1)).join('')}</div>`);
  avWatchPosters();
  restoreScroll();
  document.getElementById('back').onclick = () => goBackTo('#/biblioteca');
}

// Al quitar un título: desaparece de la pantalla sin recargarla (se conserva la posición).
function onLibraryItemRemoved(contentId) {
  $view.querySelectorAll('.poster[data-cid]').forEach(el => {
    if (el.dataset.cid !== contentId) return;
    const $row = el.closest('.row'); el.remove();
    const n = $row ? $row.querySelectorAll('.poster').length : document.querySelectorAll('#grid .poster').length;
    const $c = ($row || $view).querySelector('.count');
    if ($c && $row) {
      const total = Math.max(0, Number(($c.textContent.match(/\d+/) || [1])[0]) - 1);
      $c.textContent = `· ${total}`;
      if (!total) $row.querySelector('.strip').innerHTML = '<p class="muted">Ya no queda ninguno.</p>';
    } else if ($c) $c.textContent = `· ${n}`;
  });
}

// ---------- Recomendaciones de TMDB ("Si te gustó esta…") ----------
// Se muestran dentro de la hoja: lo que hay debajo (catálogo, biblioteca, historial) no se pierde.
const tmdbToMeta = (r, type) => ({
  id: `tmdb:${r.id}`, type: type === 'movie' ? 'movie' : 'series',
  name: r.title || r.name, poster: r.poster_path ? `${IMG}w342${r.poster_path}` : null,
  releaseInfo: (r.release_date || r.first_air_date || '').slice(0, 4), description: r.overview,
});
async function openRecommendations(ref, title, backToItem, { replace = false } = {}) {
  if (!replace) pushLayer(backToItem);
  $sheet.innerHTML = `
    <div class="panel">
      <div class="sheet-top"><button class="sheet-back" id="sback">‹ ${esc(title)}</button><div class="grip"></div><button class="sheet-x" id="x" aria-label="Cerrar">✕</button></div>
      <h2 class="title">Si te gustó «${esc(title)}»</h2>
      <p class="muted" id="recsNote" style="margin:0 0 12px">${ref.type === 'movie' ? 'Películas' : 'Series'} recomendadas por TMDB</p>
      <div class="grid" id="recsGrid"><div class="spinner small"></div></div>
      <button class="btn btn-secondary block" id="close">Cerrar</button>
    </div>`;
  showSheet();
  $sheet.querySelector('.panel').scrollTop = 0;
  document.getElementById('x').onclick = closeSheet;
  document.getElementById('close').onclick = closeSheet;
  document.getElementById('sback').onclick = backLayer;
  const $g = document.getElementById('recsGrid');
  let list = [];
  try {
    list = (await tmdb(`${ref.type}/${ref.id}/recommendations`)).results || [];
    if (!list.length) {
      list = (await tmdb(`${ref.type}/${ref.id}/similar`)).results || [];
      if (document.getElementById('recsNote')) document.getElementById('recsNote').textContent = `TMDB no tiene recomendaciones; ${ref.type === 'movie' ? 'películas' : 'series'} similares:`;
    }
  } catch (e) { if ($g.isConnected) $g.outerHTML = `<p class="muted">No se han podido cargar (${esc(e.message)})</p>`; return; }
  if (!$g.isConnected) return;
  const metas = list.slice(0, 20).map(r => tmdbToMeta(r, ref.type));
  if (!metas.length) { $g.outerHTML = '<p class="muted">TMDB no tiene recomendaciones para este título.</p>'; return; }
  $g.innerHTML = metas.map((m, i) => posterHtml(m, i, 'r')).join('');
  $g.onclick = ev => {
    const el = ev.target.closest('.poster[data-r]');
    if (el) openItemSheet(metas[Number(el.dataset.r)], 'catalog', {
      back: { label: 'Recomendaciones', fn: () => openRecommendations(ref, title, backToItem, { replace: true }) },
    });
  };
}

// ===========================================================================
// HISTORIAL (lo visto en Nuvio; el historial de Trakt no se gestiona aquí)
// ===========================================================================
const pullHistory = profile => rpc('sync_pull_watched_items', { p_profile_id: profile, p_page: 1, p_page_size: 5000 }).then(l => l || []);

// Agrupa por título: una entrada por película o serie (con sus episodios vistos).
function historyGroups(rows) {
  const map = new Map();
  for (const r of rows) {
    const type = r.content_type === 'movie' ? 'movie' : 'series';
    const k = `${type}|${r.content_id}`;
    let g = map.get(k);
    if (!g) map.set(k, g = { id: r.content_id, type, name: r.title || r.content_id, last: 0, eps: new Set(), lastEp: null });
    const t = Number(r.watched_at) || 0;
    if (r.season != null && r.episode != null) g.eps.add(`${r.season}x${r.episode}`);
    if (t >= g.last) {
      g.last = t;
      if (r.title) g.name = r.title;
      if (r.season != null && r.episode != null) g.lastEp = { s: r.season, e: r.episode };
    }
  }
  return [...map.values()].sort((a, b) => b.last - a.last);
}
const MONTHS = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
function dateBucket(ms) {
  const d = new Date(ms), now = new Date();
  const day = x => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diff = Math.round((day(now) - day(d)) / 86400000);
  if (!ms) return 'Sin fecha';
  if (diff <= 0) return 'Hoy';
  if (diff === 1) return 'Ayer';
  if (diff < 7) return 'Esta semana';
  const m = MONTHS[d.getMonth()];
  return d.getFullYear() === now.getFullYear() ? m[0].toUpperCase() + m.slice(1) : `${m[0].toUpperCase() + m.slice(1)} ${d.getFullYear()}`;
}
const shortDate = ms => ms ? `${new Date(ms).getDate()} ${MONTHS[new Date(ms).getMonth()].slice(0, 3)}` : '';
const pad2 = n => String(n).padStart(2, '0');
function historySubtitle(g) {
  if (g.type === 'movie') return `Película · vista el ${shortDate(g.last)}`;
  const parts = ['Serie'];
  if (g.eps.size) parts.push(`${g.eps.size} ${g.eps.size === 1 ? 'episodio' : 'episodios'}`);
  if (g.lastEp) parts.push(`último T${g.lastEp.s}·E${pad2(g.lastEp.e)}`);
  else parts.push('marcada como vista');
  parts.push(shortDate(g.last));
  return parts.join(' · ');
}

// Póster y título en español de cada título del historial (TMDB), guardados en el móvil.
if (!store.get('metaCache')) store.set('metaCache', {});
async function historyMeta(g) {
  const cache = store.get('metaCache');
  const key = `${g.type}|${g.id}`;
  if (cache[key]) return cache[key];
  let out = null;
  const tm = String(g.id).match(/^tmdb:(\d+)/);
  if (/^tt\d+/.test(g.id)) {
    const f = await tmdb(`find/${g.id}`, { external_source: 'imdb_id' });
    const r = (g.type === 'movie' ? f.movie_results : f.tv_results)?.[0] || f.movie_results?.[0] || f.tv_results?.[0];
    if (r) out = { name: r.title || r.name, poster: r.poster_path ? `${IMG}w185${r.poster_path}` : null };
  } else if (tm) {
    const r = await tmdb(`${g.type === 'movie' ? 'movie' : 'tv'}/${tm[1]}`);
    out = { name: r.title || r.name, poster: r.poster_path ? `${IMG}w185${r.poster_path}` : null };
  }
  out = out || { name: null, poster: null };
  cache[key] = out; saveStoreSoon('metaCache', 1500);
  return out;
}
// Cachés del móvil: se guardan una sola vez por tanda (no en cada título) y con tope de entradas.
const saveTimers = {};
function saveStoreSoon(name, max) {
  clearTimeout(saveTimers[name]);
  saveTimers[name] = setTimeout(() => {
    const c = store.get(name) || {};
    const keys = Object.keys(c);
    if (keys.length > max) keys.slice(0, keys.length - max).forEach(k => delete c[k]);
    store.set(name, c);
  }, 800);
}

let historyState = null;
async function viewHistory() {
  const profile = activeProfile();
  loading('Cargando el historial…');
  let rows;
  try { rows = await pullHistory(profile); } catch (e) { return onError(e); }
  if (activeSection !== 'historial') return;
  const groups = historyGroups(rows);
  if (!groups.length) return render(`<div class="card"><p style="margin:0 0 6px"><b>${esc(profileName(profile))}</b> no tiene historial en Nuvio.</p><p class="muted" style="margin:0">Si este perfil guarda lo visto en Trakt, se gestiona allí y no aparece en MiNuvio.</p></div>`);
  historyState = { groups, shown: 0, metas: [] };
  metasOnScreen = [];
  render(`
    ${REC_ROWS.map(r => `
    <section class="row recs-row" data-type="${r.type}">
      <h3 class="row-title">${r.title} <span class="muted count"></span> <a class="see-all hidden" href="#/historial/${r.slug}">Ver todas ›</a></h3>
      <div class="strip"><div class="spinner small"></div></div>
    </section>`).join('')}
    <h3 class="row-title">Visto <span class="muted">· ${groups.length} títulos</span></h3>
    <div id="hist"></div><div id="histMore"></div>`);
  fillRecsRow(profile, groups);
  const keepScroll = pendingScroll;
  const $h = document.getElementById('hist');
  $h.onclick = ev => {
    const el = ev.target.closest('li[data-h]');
    if (el) openItemSheet(historyState.metas[Number(el.dataset.h)], 'catalog');
  };
  showMoreHistory();
  // Al volver atrás, se cargan las tandas necesarias para recuperar la posición.
  while (keepScroll != null && document.body.scrollHeight < keepScroll + window.innerHeight && historyState.shown < groups.length) showMoreHistory();
  restoreScroll();
}
function showMoreHistory() {
  const st = historyState, $h = document.getElementById('hist'), $more = document.getElementById('histMore');
  if (!$h) return;
  const page = st.groups.slice(st.shown, st.shown + 40);
  for (const g of page) {
    const bucket = dateBucket(g.last);
    let $ul = $h.lastElementChild;
    if ($h.dataset.bucket !== bucket || !$ul) {
      $h.insertAdjacentHTML('beforeend', `<h3 class="hist-day">${esc(bucket)}</h3><ul class="results hist"></ul>`);
      $h.dataset.bucket = bucket;
      $ul = $h.lastElementChild;
    }
    const i = st.metas.push({ id: g.id, type: g.type, name: g.name }) - 1;
    $ul.insertAdjacentHTML('beforeend', `<li data-h="${i}"><img loading="lazy" alt="" src="${BLANK}"><div><div class="t">${esc(g.name)}</div><div class="muted">${esc(historySubtitle(g))}</div></div></li>`);
  }
  const from = st.shown;
  st.shown += page.length;
  $more.innerHTML = st.shown < st.groups.length ? '<button class="btn btn-secondary block" id="histMoreBtn">Cargar más</button>' : '';
  const b = document.getElementById('histMoreBtn'); if (b) b.onclick = showMoreHistory;
  // Pósters y títulos en español, de pocos en pocos.
  (async () => {
    for (let i = from; i < st.shown; i += 6) {
      await Promise.all(st.groups.slice(i, i + 6).map(async (g, j) => {
        try {
          const m = await historyMeta(g);
          const idx = i + j, meta = st.metas[idx];
          if (m.poster) meta.poster = m.poster.replace('/w185/', '/w342/');
          if (m.name) meta.name = m.name;
          const li = $h.querySelector(`li[data-h="${idx}"]`);
          if (!li) return;
          if (m.poster) li.querySelector('img').src = m.poster;
          if (m.name) li.querySelector('.t').textContent = m.name;
        } catch { /* sin póster */ }
      }));
      if (!$h.isConnected) return;
    }
  })();
}

// ---------- "Recomendado para ti": recomendaciones de TMDB combinadas a partir del historial ----------
// 1) Los 15 títulos vistos más recientes, con más peso lo reciente y las series con muchos episodios.
// 2) Recomendaciones de TMDB de cada uno. 3) Puntos por aparecer muchas veces y arriba en cada lista.
// 4) Fuera lo ya visto. Cada resultado guarda "porque viste…" (los títulos que más le aportan).
let recsCache = { key: null, list: null };
if (!store.get('refCache')) store.set('refCache', {});
async function refOfHistory(g) {
  const cache = store.get('refCache');
  const key = `${g.type}|${g.id}`;
  if (key in cache) return cache[key];
  let ref = null;
  const tm = String(g.id).match(/^tmdb:(\d+)/);
  if (/^tt\d+/.test(g.id)) ref = await refFromImdb(g.id).catch(() => null);
  else if (tm) ref = { type: g.type === 'movie' ? 'movie' : 'tv', id: tm[1] };
  cache[key] = ref; saveStoreSoon('refCache', 3000);
  return ref;
}
async function computeRecs(groups) {
  const sources = groups.slice(0, 15);
  const recent = groups.slice(0, 80);
  // Referencias de TMDB de lo visto (para excluirlo) y de las fuentes.
  const refs = await Promise.all(recent.map(g => refOfHistory(g)));
  const seen = new Set(refs.filter(Boolean).map(r => `${r.type}|${r.id}`));
  const score = new Map();
  await Promise.all(sources.map(async (g, i) => {
    const ref = refs[i];
    if (!ref) return;
    const w = (1 - i / 20) * (g.type === 'movie' ? 1 : Math.min(1 + g.eps.size / 10, 2));
    let list = [];
    try { list = (await tmdb(`${ref.type}/${ref.id}/recommendations`)).results || []; } catch { return; }
    list.slice(0, 20).forEach((r, rank) => {
      const key = `${ref.type}|${r.id}`;
      if (seen.has(key)) return;
      const pts = w * (1 - rank / 25);
      const e = score.get(key) || { meta: tmdbToMeta(r, ref.type), pts: 0, from: new Map() };
      e.pts += pts;
      e.from.set(g.name, (e.from.get(g.name) || 0) + pts);
      score.set(key, e);
    });
  }));
  return [...score.values()].sort((a, b) => b.pts - a.pts).slice(0, 120).map(e => {
    const names = [...e.from.entries()].sort((a, b) => b[1] - a[1]).map(([n]) => n);
    const extra = names.length > 2 ? ` y ${names.length - 2} más` : '';
    return { ...e.meta, reason: `Porque viste ${names.slice(0, 2).map(n => `«${n}»`).join(' y ')}${extra}` };
  });
}
async function getRecs(profile, groups) {
  const key = `${profile}|${groups.length}|${groups[0]?.last || 0}`;
  if (recsCache.key !== key) recsCache = { key, list: await computeRecs(groups) };
  return recsCache.list;
}
// Recomendaciones separadas en series y películas (hasta 40 de cada).
const REC_ROWS = [
  { type: 'series', title: 'Series para ti', slug: 'series' },
  { type: 'movie', title: 'Películas para ti', slug: 'peliculas' },
];
const recsOfType = (list, type) => list.filter(m => (m.type === 'movie') === (type === 'movie')).slice(0, 40);
async function fillRecsRow(profile, groups) {
  let list;
  try { list = await getRecs(profile, groups); } catch (e) { list = null; }
  for (const r of REC_ROWS) {
    const $row = $view.querySelector(`.recs-row[data-type="${r.type}"]`);
    if (!$row?.isConnected) return;
    const $strip = $row.querySelector('.strip');
    if (!list) { $strip.innerHTML = '<p class="muted">No se han podido cargar las recomendaciones.</p>'; continue; }
    const items = recsOfType(list, r.type);
    if (!items.length) { $strip.innerHTML = `<p class="muted">Aún no hay ${r.type === 'movie' ? 'películas' : 'series'} recomendadas para lo que has visto.</p>`; continue; }
    $row.querySelector('.count').textContent = `· ${items.length}`;
    $row.querySelector('.see-all').classList.toggle('hidden', items.length <= 20);
    $strip.innerHTML = items.slice(0, 20).map(m => posterHtml(m, metasOnScreen.push(m) - 1)).join('');
  }
}
async function viewRecsAll(type) {
  const profile = activeProfile();
  const row = REC_ROWS.find(r => r.type === type);
  loading('Buscando recomendaciones…');
  let list;
  try { list = recsOfType(await getRecs(profile, historyGroups(await pullHistory(profile))), type); } catch (e) { return onError(e); }
  metasOnScreen = [];
  render(`
    <button class="btn btn-secondary btn-sm back" id="back">‹ Historial</button>
    <h2 class="title">${row.title} <span class="muted count">· ${list.length}</span></h2>
    <p class="muted" style="margin:-6px 0 12px">Según lo último que has visto en ${esc(profileName(profile))} (recomendaciones de TMDB).</p>
    <div class="grid" id="grid">${list.map(m => posterHtml(m, metasOnScreen.push(m) - 1)).join('')}</div>`);
  document.getElementById('back').onclick = () => goBackTo('#/historial');
  restoreScroll();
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
const rowsCache = new Map(); // primera página de cada fila, para no recargar al volver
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

function posterHtml(m, idx, attr = 'i') {
  // Sin carátula en el addon: se busca en TMDB al llegar a ella (posterSeen).
  const img = m.poster ? `<img loading="lazy" src="${esc(m.poster)}" alt="">` : `<img src="${BLANK}" data-none="1" alt="">`;
  return `<div class="poster" data-${attr}="${idx}" data-cid="${esc(m.id)}" data-type="${m.type === 'movie' ? 'movie' : 'series'}">${img}<div class="cap">${esc(m.name)}</div></div>`;
}

// Carátulas de repuesto. Algunos addons (PeLis) no mandan la carátula de TMDB, sino la de un
// servidor de terceros que puede fallar o no contestar. En ese caso se usa la de TMDB y, si
// tampoco hay, el nombre del título.
const POSTER_WAIT = 6000; // ms que se espera a una carátula visible antes de cambiarla
const slowHosts = new Set(); // servidores que no han contestado: no se vuelven a esperar
const hostOf = u => { try { return new URL(u, location.href).host; } catch { return ''; } };
async function posterFallback(img) {
  if (img.dataset.fb) { // ya era la de repuesto
    if (img.dataset.fb === 'tmdb') posterName(img);
    return;
  }
  img.dataset.fb = 'wait';
  const p = img.closest('.poster');
  let url = null;
  try { url = (await historyMeta({ type: p.dataset.type, id: p.dataset.cid })).poster; } catch { /* sin TMDB: el nombre */ }
  if (!url) return posterName(img);
  img.dataset.fb = 'tmdb';
  img.src = url.replace('/w185/', '/w342/');
}
function posterName(img) {
  const $ph = document.createElement('div');
  $ph.className = 'ph';
  $ph.textContent = img.closest('.poster')?.querySelector('.cap')?.textContent || '';
  img.replaceWith($ph);
}
const posterSeen = new IntersectionObserver(entries => entries.forEach(({ isIntersecting, target: img }) => {
  if (!isIntersecting) return;
  posterSeen.unobserve(img);
  if (img.dataset.none) return posterFallback(img);
  if (img.complete && img.naturalWidth) return;
  const host = hostOf(img.src);
  if (slowHosts.has(host)) return posterFallback(img);
  setTimeout(() => {
    if (!img.isConnected || img.dataset.fb || img.complete) return;
    slowHosts.add(host);
    posterFallback(img);
  }, POSTER_WAIT);
}), { rootMargin: '200px' });
for (const $box of [$view, $sheet]) {
  // «error» no sube por el árbol: se escucha en la fase de captura.
  $box.addEventListener('error', ev => { if (ev.target.matches?.('.poster img')) posterFallback(ev.target); }, true);
  new MutationObserver(muts => muts.forEach(mu => mu.addedNodes.forEach(n => {
    if (n.nodeType === 1) (n.matches('.poster') ? [n] : [...n.querySelectorAll('.poster')])
      .forEach(p => { const img = p.querySelector('img'); if (img) posterSeen.observe(img); });
  }))).observe($box, { childList: true, subtree: true });
}

// Un único oyente para los pósters de cualquier pantalla (antes se añadía uno por visita
// y un toque llegaba a abrir la ficha varias veces).
let metasOnScreen = [];
$view.addEventListener('click', ev => {
  const el = ev.target.closest('.poster[data-i]');
  if (el) openItemSheet(metasOnScreen[Number(el.dataset.i)], activeSection === 'biblioteca' ? 'library' : 'catalog');
});

async function viewCatalogs() {
  const profile = activeProfile();
  loading('Cargando catálogos…');
  let list;
  try { list = await profileCatalogs(profile); } catch (e) { return onError(e); }
  if (activeSection !== 'catalogos' || location.hash.split('/').length > 2) return; // el usuario ya se fue
  metasOnScreen = [];
  const warn = catalogsCache.failed?.length ? `<p class="msg info">No se han podido leer estos addons: ${esc(catalogsCache.failed.join(', '))}.</p>` : '';
  if (!list.length) return render(`${warn}<div class="card"><p class="muted" style="margin:0">El inicio de ${esc(profileName(profile))} no tiene catálogos de addons.</p></div>`);
  render(warn + list.map(c => `
    <section class="row" data-key="${c.key}">
      <h3 class="row-title">${esc(c.title)} <span class="muted">· ${c.type === 'movie' ? 'Películas' : 'Series'}</span> <a class="see-all" href="#/catalogos/${c.key}">Ver todas ›</a></h3>
      <div class="strip"><div class="spinner small"></div></div>
    </section>`).join(''));
  const fill = ($strip, metas) => {
    $strip.innerHTML = metas.length ? metas.map(m => posterHtml(m, metasOnScreen.push(m) - 1)).join('') : '<p class="muted">Vacío</p>';
  };
  // Primero las filas ya cargadas (al volver se ven al instante y en la misma posición).
  const pending = [];
  for (const c of list) {
    const $strip = $view.querySelector(`.row[data-key="${c.key}"] .strip`);
    const key = `${profile}|${c.base}|${c.type}|${c.id}`;
    if (rowsCache.has(key)) fill($strip, rowsCache.get(key)); else pending.push({ c, $strip, key });
  }
  restoreScroll();
  await Promise.all(pending.map(async ({ c, $strip, key }) => {
    try {
      const metas = (await catalogPage(c)).slice(0, 20);
      rowsCache.set(key, metas);
      if ($strip.isConnected) fill($strip, metas);
    } catch (e) { if ($strip.isConnected) $strip.innerHTML = `<p class="muted">No se ha podido cargar (${esc(e.message)})</p>`; }
  }));
}

async function viewCatalog(key) {
  loading('Cargando catálogo…');
  let cat;
  try { cat = (await profileCatalogs(activeProfile())).find(c => c.key === key); } catch (e) { return onError(e); }
  if (!cat) return go('#/catalogos');
  metasOnScreen = [];
  const seen = new Set();
  let skip = 0;
  render(`
    <button class="btn btn-secondary btn-sm back" id="back">‹ Catálogos</button>
    <h2 class="title">${esc(cat.title)} <span class="muted">· ${cat.type === 'movie' ? 'Películas' : 'Series'}</span></h2>
    <div class="grid" id="grid"></div>
    <div id="more"></div>`);
  document.getElementById('back').onclick = () => goBackTo('#/catalogos');
  const $grid = document.getElementById('grid');
  const $more = document.getElementById('more');
  const load = async () => {
    $more.innerHTML = '<div class="spinner small"></div>';
    try {
      const metas = await catalogPage(cat, skip);
      const fresh = metas.filter(m => !seen.has(m.id) && seen.add(m.id));
      skip += metas.length;
      $grid.insertAdjacentHTML('beforeend', fresh.map(m => posterHtml(m, metasOnScreen.push(m) - 1)).join(''));
      if (!$grid.children.length) $grid.outerHTML = '<p class="muted">Este catálogo está vacío.</p>';
      $more.innerHTML = cat.skip && fresh.length ? '<button class="btn btn-secondary block" id="loadMore">Cargar más</button>' : '';
      const b = document.getElementById('loadMore');
      if (b) b.onclick = load;
    } catch (e) { $more.innerHTML = `<p class="muted">No se ha podido cargar (${esc(e.message)})</p>`; }
  };
  load();
}

// ---------- Ficha de un título del catálogo (hoja inferior) ----------
// Aviso de resultado dentro de la ficha: recuadro de color y siempre a la vista.
function sheetStatus($el, text, kind = 'info') {
  if (!$el) return;
  if (kind === 'progress') { $el.className = 'muted center'; $el.textContent = text; return; }
  $el.className = `msg ${kind} sheet-msg`;
  $el.textContent = text;
  $el.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
}
let sheetBase = 0; // nº de capas que había antes de abrir la hoja
function showSheet() { $sheet.classList.remove('hidden'); document.body.classList.add('sheet-open'); }
function hideSheet() { $sheet.classList.add('hidden'); $sheet.innerHTML = ''; document.body.classList.remove('sheet-open'); }
// Cerrar la hoja entera (ficha, recomendaciones y avisos), como pulsar atrás varias veces.
function closeSheet() { if (layers.length > sheetBase) closeLayersTo(sheetBase); else hideSheet(); }
$sheet.addEventListener('click', ev => { if (ev.target === $sheet) closeSheet(); });
// Una caja de la ficha (confirmación, aviso, elegir perfil) también es una capa: atrás la cierra.
function openBox(close) { pushLayer(close); }

// mode: 'catalog' (botón Añadir) o 'library' (Copiar, Mover, Quitar). Siempre sobre el perfil activo.
// opts.back: { label, fn } vuelve a la pantalla anterior dentro de la hoja (recomendaciones).
// opts.replace: redibuja sin crear otro paso de historial. opts.fromAdd: viene de Añadir
// (muestra "No es este: buscar otro"). opts.faId: ficha de FilmAffinity de origen.
async function openItemSheet(meta, mode = 'catalog', opts = {}) {
  if (!meta) return;
  if (!opts.replace) {
    if ($sheet.classList.contains('hidden')) sheetBase = layers.length;
    pushLayer(opts.back ? opts.back.fn : hideSheet);
  }
  const profile = activeProfile();
  const year = yearOf(meta.releaseInfo || meta.year || meta.released);
  $sheet.innerHTML = `
    <div class="panel">
      <div class="sheet-top">${opts.back ? `<button class="sheet-back" id="sback">‹ ${esc(opts.back.label)}</button>` : ''}<div class="grip"></div><button class="sheet-x" id="x" aria-label="Cerrar">✕</button></div>
      <div class="hero">
        <img id="heroImg" ${meta.poster ? `src="${esc(meta.poster)}"` : 'class="hidden"'} alt="">
        <div>
          <h2 id="sheetTitle">${esc(meta.name || '…')}</h2>
          <span class="badge">${typeLabel(meta.type)}</span><span id="yearBadge">${year ? `<span class="badge">${esc(year)}</span>` : ''}</span><span id="extra">${meta.type === 'movie' ? '' : '<span class="badge">…</span>'}</span>
          <p class="muted" id="orig" style="margin:6px 0 0"></p>
          ${meta.reason ? `<p class="muted reason">${esc(meta.reason)}</p>` : ''}
        </div>
      </div>
      <p class="overview" id="ov">${esc(meta.description || '')}</p>
      <p class="msg info hidden" id="noImdb">Este título no tiene ID de IMDb; se guardará con su ID de TMDB y puede que Nuvio lo muestre peor.</p>
      <p class="sheet-label">Ver en</p>
      <div id="openNotice" class="notice hidden"></div>
      <div class="services" id="openIn">${SERVICES.map(sv => `
        <a class="service" data-sv="${sv.id}" target="_blank" rel="noopener" href="${esc(serviceUrl(sv.id, { title: meta.name, type: meta.type === 'movie' ? 'movie' : 'tv', imdb: (String(meta.id).match(/^tt\d+/) || [])[0] }))}"><img src="${favicon(sv.domain)}" alt=""><span>${esc(sv.name)}</span></a>`).join('')}</div>
      <div id="avBox" class="hidden"></div>
      <button class="btn btn-secondary block hidden" id="recs">Si te gustó esta…</button>
      ${mode === 'library' ? `
      ${(store.get('profiles') || []).length > 1 ? `
      <div class="btn-row" id="xferBtns">
        <button class="btn btn-secondary" id="copyBtn">Copiar a otro perfil</button>
        <button class="btn btn-secondary" id="moveBtn">Mover a otro perfil</button>
      </div>
      <div id="xferBox" class="hidden"></div>` : ''}
      <button class="btn btn-danger-soft block" id="remove">Quitar de la biblioteca</button>
      <div id="confirmBox" class="confirm hidden">
        <p style="margin:0 0 10px">¿Quitar <b>${esc(meta.name)}</b> de la biblioteca de <b>${esc(profileName(profile))}</b>?</p>
        <div class="btn-row"><button class="btn btn-secondary" id="no">No</button><button class="btn btn-danger" id="yes">Sí, quitar</button></div>
      </div>` : `
      <button class="btn btn-primary block" id="add" disabled>Añadir a la biblioteca</button>
      ${opts.fromAdd ? '<button class="btn btn-secondary block" id="other">No es este: buscar otro</button>' : ''}`}
      <p class="muted center" id="libStatus" style="margin:8px 0 0"></p>
      <button class="btn btn-secondary block" id="close">Cerrar</button>
    </div>`;
  showSheet();
  $sheet.querySelector('.panel').scrollTop = 0;
  document.getElementById('close').onclick = closeSheet;
  document.getElementById('x').onclick = closeSheet;
  if (opts.back) document.getElementById('sback').onclick = backLayer;
  const $fa = document.getElementById('openIn');
  const $st = document.getElementById('libStatus');
  if (mode === 'library') { setupRemove(meta, profile); setupTransfer(meta, profile); }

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
    // Datos que faltaban al abrir (p. ej. al venir de un enlace solo con el ID).
    document.getElementById('sheetTitle').textContent = info.item.name;
    if (!year && info.item.release_info) document.getElementById('yearBadge').innerHTML = `<span class="badge">${esc(info.item.release_info)}</span>`;
    if (mode === 'catalog' && !info.hasImdb) document.getElementById('noImdb').classList.remove('hidden');
    if (info.originalTitle && info.originalTitle !== info.item.name) document.getElementById('orig').textContent = info.originalTitle;
    document.getElementById('extra').innerHTML = seriesBadges(info.series);
    if (!meta.description && info.item.description) document.getElementById('ov').textContent = info.item.description;
    const $hi = document.getElementById('heroImg');
    if ($hi && info.item.poster && !$hi.naturalWidth) { // sin carátula, o no ha cargado
      $hi.src = info.item.poster;
      $hi.classList.remove('hidden');
    }
  }
  if (ref) {
    const $r = document.getElementById('recs');
    $r.classList.remove('hidden');
    $r.onclick = () => openRecommendations(ref, title, () => openItemSheet(meta, mode, { ...opts, replace: true }));
  }
  // Enlaces "Ver en" con los IDs ya resueltos (ficha exacta donde se puede).
  const links = { title, original, type: ref?.type || (meta.type === 'movie' ? 'movie' : 'tv'), imdb, tmdb: ref?.id };
  $fa.querySelectorAll('.service').forEach(a => { a.href = serviceUrl(a.dataset.sv, links); });
  const $lb = $fa.querySelector('[data-sv="letterboxd"]');
  if (links.type !== 'movie' && $lb) { $lb.classList.add('na'); $lb.title = 'Letterboxd solo tiene películas'; }
  // FilmAffinity: ficha directa si Wikidata la conoce. Si no, búsqueda por el título en
  // castellano, con un aviso previo y el título en inglés copiado al portapapeles.
  const $f = $fa.querySelector('[data-sv="filmaffinity"]');
  let faDirect = false;
  filmAffinityUrl({ imdb, title }).then(({ url, direct }) => { if ($f) $f.href = url; faDirect = direct; }).catch(() => {});
  let english = null;
  if (ref) tmdb(`${ref.type}/${ref.id}`, { language: 'en-US' }).then(d => { english = d.title || d.name || null; }).catch(() => {});
  if ($f) $f.onclick = ev => {
    const en = english || (original && isLatin(original) ? original : null);
    if (faDirect || !en || norm(en) === norm(title)) return; // ficha directa o mismo título: se abre sin más
    ev.preventDefault();
    showFaNotice($f.href, title, en);
  };
  // ¿Está cacheado en AllDebrid? (debrid-cache.js; solo con AllDebrid conectado)
  avFillSheet(document.getElementById('avBox'), { imdb, type: meta.type === 'movie' || ref?.type === 'movie' ? 'movie' : 'series', name: title });
  if (mode === 'library') return;
  // Añadir a la biblioteca del perfil activo sin salir de la ficha (lo de debajo no se pierde).
  const $add = document.getElementById('add');
  const $other = document.getElementById('other');
  if ($other) $other.onclick = () => {
    if (opts.fromSearch) return closeSheet(); // se vuelve al buscador, con la búsqueda que había
    // De la ficha al buscador sin añadir un paso de historial: atrás vuelve a Añadir.
    const depth = sheetBase;
    replaceTopLayer(() => { current.faId = null; viewAdd(); });
    layers.length = depth + 1;
    hideSheet();
    viewSearch(title, { replace: true });
  };
  if (!info) { $add.textContent = 'No se puede añadir (sin ficha en TMDB)'; return; }
  sheetStatus($st, 'Comprobando la biblioteca…', 'progress');
  try {
    const lib = await getLibrary(profile);
    if (!$sheet.contains($add)) return;
    const there = lib.some(x => x.content_id === info.item.content_id);
    if (there) sheetStatus($st, `✓ Ya está en la biblioteca de ${profileName(profile)}.`, 'info'); else sheetStatus($st, '', 'progress');
    $add.disabled = there;
  } catch (e) { sheetStatus($st, e.message, 'err'); if (e instanceof NeedLogin) return onError(e); }
  $add.onclick = async () => {
    $add.disabled = true; sheetStatus($st, 'Añadiendo…', 'progress');
    try {
      const res = await addToLibrary(profile, { ...info.item, added_at: Date.now() });
      if (opts.faId) { const m = store.get('map'); m[opts.faId] = ref; store.set('map', m); }
      sheetStatus($st, `✓ Añadido a la biblioteca de ${profileName(profile)}.` +
        (res.restored ? ` (Faltaban ${res.restored} títulos y se han vuelto a guardar.)` : ''), 'ok');
    } catch (e) {
      sheetStatus($st, e.message, 'err'); $add.disabled = false;
      if (e instanceof NeedLogin) onError(e);
    }
  };
}

// Aviso antes de abrir un servicio: explica qué hacer si no encuentra el título y copia un
// título al portapapeles al pulsar el botón (primero copia, con la app aún en primer plano, y luego abre).
function showOpenNotice({ url, html, copy, service }) {
  const $box = document.getElementById('openNotice');
  if (!$box) return;
  const hide = () => { $box.classList.add('hidden'); $box.innerHTML = ''; };
  openBox(hide);
  $box.innerHTML = `${html}
    <div class="btn-row"><button class="btn btn-secondary" id="ntCancel">Cancelar</button><button class="btn btn-primary grow" id="ntGo">Abrir ${esc(service)}</button></div>`;
  $box.classList.remove('hidden');
  $box.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  document.getElementById('ntCancel').onclick = backLayer;
  document.getElementById('ntGo').onclick = async () => {
    let copied = false;
    try { await navigator.clipboard.writeText(copy); copied = true; } catch { /* sin permiso: el título queda a la vista */ }
    $box.innerHTML = `<p style="margin:0">${copied ? 'Título copiado' : 'No se ha podido copiar; el título es'}: <b>«${esc(copy)}»</b>.</p>`;
    const w = window.open(url, '_blank');
    if (w) w.opener = null; else location.href = url; // si el navegador bloqueara la pestaña nueva
  };
}
function showFaNotice(url, title, english) {
  showOpenNotice({ url, copy: english, service: 'FilmAffinity', html: `
    <p style="margin:0 0 8px">Se buscará en FilmAffinity por el título en castellano: <b>«${esc(title)}»</b>.</p>
    <p style="margin:0 0 10px">Si no aparece, pega en su buscador el título en inglés, que se copiará al portapapeles: <b>«${esc(english)}»</b>.</p>` });
}
// Quitar de la biblioteca, con confirmación dentro de la ficha.
function setupRemove(meta, profile) {
  const $rm = document.getElementById('remove');
  const $box = document.getElementById('confirmBox');
  const $st = document.getElementById('libStatus');
  let removed = false;
  const hide = () => { $box.classList.add('hidden'); if (!removed) $rm.classList.remove('hidden'); };
  $rm.onclick = () => { openBox(hide); $rm.classList.add('hidden'); $box.classList.remove('hidden'); };
  document.getElementById('no').onclick = backLayer;
  document.getElementById('yes').onclick = async () => {
    const $yes = document.getElementById('yes');
    $yes.disabled = true; document.getElementById('no').disabled = true;
    sheetStatus($st, 'Quitando…', 'progress');
    try {
      const res = await removeFromLibrary(profile, { content_id: meta.id, content_type: meta.libType || meta.type });
      removed = true;
      backLayer(); // cierra la confirmación
      sheetStatus($st, `✓ Quitado de la biblioteca de ${profileName(profile)}.` +
        (res.restored ? ` (Faltaban ${res.restored} títulos más y se han vuelto a guardar.)` : ''), 'ok');
      onLibraryItemRemoved(meta.id);
      document.getElementById('xferBtns')?.classList.add('hidden');
    } catch (e) {
      sheetStatus($st, e.message, 'err'); $yes.disabled = false; document.getElementById('no').disabled = false;
      if (e instanceof NeedLogin) onError(e);
    }
  };
}

// Copiar o mover un título de la biblioteca a otro perfil: se elige el perfil de destino
// dentro de la ficha. Mover = copiar (comprobado) y después quitar del perfil activo.
function setupTransfer(meta, profile) {
  const $copy = document.getElementById('copyBtn');
  if (!$copy) return;
  const $btns = document.getElementById('xferBtns');
  const $box = document.getElementById('xferBox');
  const $rm = document.getElementById('remove');
  const $st = document.getElementById('libStatus');
  const others = (store.get('profiles') || []).filter(p => p.index !== profile);
  let done = false; // tras mover, no se vuelven a mostrar los botones
  const reset = () => { $box.classList.add('hidden'); $box.innerHTML = ''; if (!done) { $btns.classList.remove('hidden'); $rm.classList.remove('hidden'); } };
  const item = () => ({ ...slim(meta.lib || {}), content_id: meta.id, content_type: meta.libType || meta.type, added_at: Date.now() });

  const pick = move => {
    openBox(reset);
    $btns.classList.add('hidden'); $rm.classList.add('hidden'); sheetStatus($st, '', 'progress');
    $box.innerHTML = `
      <p style="margin:0 0 8px">${move ? 'Mover' : 'Copiar'} <b>${esc(meta.name)}</b> a la biblioteca de:</p>
      <div class="profile-list">${others.map(p => `
        <button class="profile-btn small" data-idx="${p.index}"><span class="dot" style="background:${esc(p.color || '#6b7280')}"></span>${esc(p.name)}</button>`).join('')}</div>
      <button class="btn btn-secondary block" id="xferCancel">Cancelar</button>`;
    $box.classList.remove('hidden');
    document.getElementById('xferCancel').onclick = backLayer;
    $box.querySelectorAll('.profile-btn').forEach(b => b.onclick = () => {
      const dest = Number(b.dataset.idx);
      if (move) return confirmMove(dest);
      run(false, dest);
    });
  };
  const confirmMove = dest => {
    $box.innerHTML = `
      <div class="confirm" style="margin-top:0">
        <p style="margin:0 0 10px">¿Mover <b>${esc(meta.name)}</b> de <b>${esc(profileName(profile))}</b> a <b>${esc(profileName(dest))}</b>? Dejará de estar en la biblioteca de ${esc(profileName(profile))}.</p>
        <div class="btn-row"><button class="btn btn-secondary" id="mvNo">No</button><button class="btn btn-danger" id="mvYes">Sí, mover</button></div>
      </div>`;
    document.getElementById('mvNo').onclick = backLayer;
    document.getElementById('mvYes').onclick = () => run(true, dest);
  };
  const run = async (move, dest) => {
    $box.querySelectorAll('button').forEach(b => { b.disabled = true; });
    sheetStatus($st, move ? 'Moviendo…' : 'Copiando…', 'progress');
    try {
      const destLib = await pullLibrary(dest);
      const already = destLib.some(x => x.content_id === meta.id);
      let restored = 0;
      if (!already) restored += (await addToLibrary(dest, item())).restored;
      if (move) {
        restored += (await removeFromLibrary(profile, { content_id: meta.id, content_type: meta.libType || meta.type })).restored;
        onLibraryItemRemoved(meta.id);
      }
      done = move;
      backLayer(); // cierra la elección de perfil
      const where = profileName(dest), from = profileName(profile);
      sheetStatus($st, (move
        ? (already ? `✓ Ya estaba en ${where}; quitado de ${from}.` : `✓ Movido de ${from} a ${where}.`)
        : (already ? `Ya estaba en la biblioteca de ${where}; no se ha copiado de nuevo.` : `✓ Copiado a la biblioteca de ${where}.`)) +
        (restored ? ` (Faltaban ${restored} títulos y se han vuelto a guardar.)` : ''), already && !move ? 'info' : 'ok');
    } catch (e) {
      sheetStatus($st, e.message, 'err'); backLayer();
      if (e instanceof NeedLogin) onError(e);
    }
  };
  $copy.onclick = () => pick(false);
  document.getElementById('moveBtn').onclick = () => pick(true);
}

// ===========================================================================
// AÑADIR (enlaces compartidos de IMDb / FilmAffinity, búsqueda)
// ===========================================================================
let current = { faId: null };

function viewAdd() {
  render(`
    <div class="card add-card">
      <p class="add-title">Pega el enlace de una película o serie de:</p>
      <div class="services">${SERVICES.map(sv => `
        <a class="service" href="${sv.url}" target="_blank" rel="noopener"><img src="${favicon(sv.domain)}" alt=""><span>${esc(sv.name)}</span></a>`).join('')}</div>
      <input id="paste" placeholder="Pega aquí el enlace" inputmode="url" autocomplete="off">
      <button class="btn btn-primary block" id="go">Añadir</button>
      <p class="muted add-hint">También puedes compartirlo con <b>Compartir → MiNuvio</b>: desde la app del servicio o, si usas su web, desde el menú del navegador (⋮ → Compartir).</p>
    </div>
    <div class="or"><span>o</span></div>
    <button class="btn btn-soft block" id="manual"><svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="M20 20l-4-4"/></svg>Buscar por título</button>`);
  const go = () => {
    const v = document.getElementById('paste').value.trim();
    if (!v) return showMsg('Pega primero el enlace.');
    if (!parseLink(v) && hasUrl(v)) return showMsg('Ese enlace no es una ficha de película o serie de los servicios de la lista.');
    showMsg(''); openShared(v);
  };
  document.getElementById('go').onclick = go;
  document.getElementById('paste').onkeydown = e => { if (e.key === 'Enter') go(); };
  document.getElementById('manual').onclick = () => { current.faId = null; showMsg(''); viewSearch(''); };
}

// Enlaces que solo traen el título (Trakt, Letterboxd, JustWatch): busca en TMDB.
// Si la primera coincidencia es clara, va a la ficha; si no, abre el buscador con el título escrito.
async function handleSlug(link) {
  setSection('anadir');
  current.faId = null;
  if (link.short && !link.query) {
    // Enlace corto de Letterboxd sin texto: no hay forma de saber qué película es.
    showMsg('Los enlaces cortos de Letterboxd (boxd.it) no incluyen el título. Abre la película en la web de Letterboxd y copia el enlace largo (letterboxd.com/film/…), o búscala aquí por título:', 'info');
    return viewSearch('');
  }
  if (!link.query) { showMsg(`Ese enlace de ${link.service} no trae el título. Búscalo por título:`, 'info'); return viewSearch(''); }
  viewAdd(); showMsg('Buscando la ficha…', 'info');
  try {
    const params = { query: link.query };
    if (link.year) params[link.type === 'movie' ? 'primary_release_year' : 'first_air_date_year'] = link.year;
    let res = (await tmdb(`search/${link.type}`, params)).results || [];
    if (!res.length && link.year) res = (await tmdb(`search/${link.type}`, { query: link.query })).results || [];
    const top = res[0];
    const q = norm(link.query);
    const clear = top && (norm(top.title || top.name) === q || norm(top.original_title || top.original_name) === q) &&
      (res.length === 1 || link.year || norm((res[1].title || res[1].name)) !== q);
    if (clear) { showMsg(''); return viewConfirm({ type: link.type, id: String(top.id) }); }
    showMsg(link.short
      ? 'El enlace corto de Letterboxd no incluye el título; he buscado por el texto compartido. Elige el correcto:'
      : `Elige el título correcto (enlace de ${link.service}):`, 'info');
    viewSearch(link.query);
  } catch (e) { onError(e); }
}

async function handleImdb(imdbId) {
  setSection('anadir');
  current.faId = null;
  viewAdd(); showMsg('Buscando la ficha…', 'info');
  try {
    const ref = await refFromImdb(imdbId);
    if (ref) { showMsg(''); return viewConfirm(ref); }
    showMsg(`TMDB no conoce ${imdbId}. Búscalo por título:`, 'info');
    viewSearch('');
  } catch (e) { onError(e); }
}

async function handleFa(faId) {
  setSection('anadir');
  current.faId = faId;
  viewAdd(); showMsg('Buscando la ficha…', 'info');
  try {
    let ref = store.get('map')[faId];
    if (!ref) ref = await wikidataLookup(faId);
    if (ref) { showMsg(''); return viewConfirm(ref, { faId }); }
    showMsg('No la he encontrado automáticamente. Búscala por título:', 'info');
    viewSearch('');
  } catch (e) { onError(e); }
}

// Buscar por título (TMDB). Es una capa sobre Añadir: atrás o "Volver" regresan a Añadir.
function viewSearch(q, { replace = false } = {}) {
  setSection('anadir');
  if (!replace) pushLayer(() => { current.faId = null; showMsg(''); viewAdd(); });
  render(`
    <button class="btn btn-secondary btn-sm back" id="back">‹ Añadir</button>
    <div class="card">
      <input id="q" placeholder="Título de la película o serie" value="${esc(q)}" autocomplete="off">
      <ul class="results" id="res"></ul>
      ${current.faId ? `<p class="muted">Ficha de FilmAffinity: <a href="https://www.filmaffinity.com/es/film${esc(current.faId)}.html" target="_blank" rel="noopener">abrir</a></p>` : ''}
    </div>`);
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
          <img loading="lazy" src="${r.poster_path ? IMG + 'w92' + r.poster_path : BLANK}" alt="">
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
    viewConfirm({ type: li.dataset.type, id: li.dataset.id }, { fromSearch: true, faId: current.faId });
  };
  document.getElementById('back').onclick = backLayer;
  $q.focus();
  if (q) search();
}

// Abre la ficha (la misma hoja que en Catálogos, Biblioteca e Historial) sobre la pantalla Añadir.
function viewConfirm(ref, opts = {}) {
  if (activeSection !== 'anadir' || !document.getElementById('paste') && !document.getElementById('q')) { setSection('anadir'); viewAdd(); }
  openItemSheet({ id: `tmdb:${ref.id}`, type: ref.type === 'movie' ? 'movie' : 'series', name: '' }, 'catalog', { fromAdd: true, ...opts });
}

// ===========================================================================
// AJUSTES
// ===========================================================================
function needsSetup() { return !store.get('session') || !profileIsValid(); }

// Elegir el perfil activo: tras iniciar sesión y desde Ajustes. Es el único sitio donde cambia.
function viewChooseProfile(fromSettings = false) {
  const profiles = store.get('profiles') || [];
  setSection('ajustes');
  if (fromSettings) pushLayer(() => viewSettings());
  render(`
    <div class="card">
      <h2 class="title">¿Con qué perfil quieres usar MiNuvio?</h2>
      <p class="muted" style="margin:0 0 6px">Se usará en Catálogos, Biblioteca, Historial y Añadir hasta que lo cambies en Ajustes.</p>
      <div class="profile-list">${profiles.map(p => `
        <button class="profile-btn ${p.index === activeProfile() ? 'current' : ''}" data-idx="${p.index}">
          <span class="dot" style="background:${esc(p.color || '#6b7280')}"></span>${esc(p.name)}${p.index === activeProfile() ? ' <span class="muted">(actual)</span>' : ''}
        </button>`).join('')}</div>
    </div>
    ${fromSettings ? '<button class="btn btn-secondary block" id="cancel">Cancelar</button>' : ''}`);
  $view.querySelectorAll('.profile-btn').forEach(b => b.onclick = () => {
    setActiveProfile(Number(b.dataset.idx));
    debridStart();
    showMsg(`Perfil activo: ${profileName(activeProfile())}.`, 'ok');
    const pending = store.get('pending'); store.set('pending', null);
    if (pending) { setSection('anadir'); viewAdd(); return openShared(pending); }
    if (fromSettings) return backLayer(); // vuelve a Ajustes, ya con el perfil nuevo
    go('#/catalogos');
  });
  const c = document.getElementById('cancel');
  if (c) c.onclick = backLayer;
}

function viewSettings(note) {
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
      <button class="btn btn-primary block" id="save">${logged ? 'Guardar' : 'Iniciar sesión'}</button>
    </div>
    ${profiles.length && logged ? `
    <div class="card">
      <label style="margin-top:0">Perfil activo</label>
      <p style="margin:4px 0 0;font-size:18px;font-weight:600">${profileIsValid() ? esc(profileName(activeProfile())) : 'Sin elegir'}</p>
      <button class="btn btn-primary block" id="changeProfile">Cambiar de perfil</button>
      <button class="btn btn-secondary block" id="reload">Recargar perfiles y catálogos</button>
    </div>` : ''}
    ${logged && profileIsValid() ? adSettingsCard() : ''}
    ${logged && profileIsValid() ? '<div id="pelisCfg"></div>' : ''}
    ${logged ? `<button class="btn btn-danger-soft block" id="logout">Cerrar sesión de Nuvio</button>` : ''}`);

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
      const fresh = !!password;
      loading('Cargando perfiles…');
      await loadProfiles();
      clearCaches();
      // Tras iniciar sesión (o si no hay perfil válido) se pide el perfil.
      if (fresh || !profileIsValid()) { store.set('activeProfile', profileIsValid() ? activeProfile() : null); return viewChooseProfile(); }
      const pending = store.get('pending'); store.set('pending', null);
      if (pending) { setSection('anadir'); viewAdd(); return openShared(pending); }
      showMsg('Ajustes guardados.', 'ok');
      go('#/catalogos');
    } catch (e) { showMsg(e.message); viewSettings(); }
  };
  const cp = document.getElementById('changeProfile');
  if (cp) cp.onclick = () => { showMsg(''); viewChooseProfile(true); };
  const rl = document.getElementById('reload');
  if (rl) rl.onclick = async () => {
    try { clearCaches(); manifestCache.clear(); await loadProfiles(); showMsg('Perfiles y catálogos recargados.', 'ok'); viewSettings(); }
    catch (e) { onError(e); }
  };
  adSettingsBind();
  pelisSettingsFill(); // enlace a la configuración de PeLis (pelis.js)
  const lo = document.getElementById('logout');
  if (lo) lo.onclick = () => { store.set('session', null); drawProfileChip(); showMsg('Sesión cerrada.', 'ok'); viewSettings(); };
}

// ---------- Errores ----------
function onError(e) {
  console.error(e);
  if (e instanceof NeedLogin) { showMsg(e.message); setSection('ajustes'); return viewSettings(); }
  showMsg(e.message || String(e));
  if (activeSection === 'anadir') viewAdd();
  else if (['catalogos', 'biblioteca', 'historial'].includes(activeSection)) {
    render('<button class="btn btn-primary block" id="retry">Reintentar</button>');
    document.getElementById('retry').onclick = () => route();
  }
}

// ---------- Arranque ----------
// shared: el texto o enlace compartido/pegado (versiones anteriores guardaban 'tt…' o 'fa:NNNN').
// Texto compartido sin enlace (p. ej. un título): se usa para buscar por título en TMDB.
const hasUrl = t => /(https?:\/\/|www\.)\S+/i.test(String(t || ''));
function textToQuery(t) {
  return String(t || '').replace(/[“”"«»]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 100);
}
function openShared(shared) {
  if (shared === '__torrent__') { adTakeSharedFile().then(file => file ? debridShared({ file }) : (setSection('anadir'), viewAdd(), showMsg('No se ha recibido ningún archivo.'))); return; }
  if (adHasMagnet(shared)) return debridShared({ text: shared });
  const link = parseLink(shared);
  setSection('anadir');
  if (!link && !hasUrl(shared) && textToQuery(shared)) {
    current.faId = null;
    viewSearch(textToQuery(shared));
    return showMsg(`Resultados para «${textToQuery(shared)}»:`, 'info');
  }
  if (!link) { showMsg('Lo compartido no es una ficha de película o serie de los servicios admitidos.'); return viewAdd(); }
  if (link.src === 'imdb') return handleImdb(link.imdb);
  if (link.src === 'tmdb') { current.faId = null; return viewConfirm(link.ref); }
  // (imdb, fa y enlaces con título dejan la pantalla Añadir debajo de la ficha)
  if (link.src === 'fa') return handleFa(link.faId);
  return handleSlug(link);
}

(async function boot() {
  drawProfileChip();
  const p = new URLSearchParams(location.search);
  const shared = [p.get('url'), p.get('text'), p.get('title')];
  const sharedText = shared.filter(Boolean).join(' ');
  const torrent = p.get('torrent') === '1'; // .torrent compartido (lo guarda el service worker)
  const got = torrent ? '__torrent__'
    : parseLink(sharedText) || (sharedText.trim() && !hasUrl(sharedText)) ? sharedText : null;
  const isShare = shared.some(Boolean) || torrent;
  if (isShare) {
    // Queda Catálogos detrás, para que atrás no cierre la app.
    const target = torrent || adHasMagnet(sharedText) ? '#/debrid' : '#/anadir';
    history.replaceState(null, '', location.pathname + '#/catalogos');
    history.pushState(null, '', location.pathname + target);
    curHash = target;
  }
  const badShare = shared.some(Boolean) && !got;
  // Versiones anteriores guardaban aquí lo compartido antes del login.
  const legacy = store.get('pendingFa'); if (legacy) { store.set('pending', legacy); store.set('pendingFa', null); }

  // Perfiles: versión antigua sin "usa addons principales" → recargar.
  if (store.get('session') && !(store.get('profiles') || []).every(x => 'usesPrimaryAddons' in x)) { try { await loadProfiles(); } catch (e) { return onError(e); } }
  if (needsSetup()) { if (got) store.set('pending', got); return route(); }
  drawProfileChip();
  debridStart();
  if (got) { if (curHash !== '#/debrid') { setSection('anadir'); viewAdd(); } return openShared(got); }
  if (badShare) { setSection('anadir'); viewAdd(); return showMsg('Lo compartido no es una ficha de película o serie de los servicios admitidos.'); }
  route();
})();

if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('sw.js').catch(() => {});
  // Al tocar una notificación con la app ya abierta, el service worker pide ir a su pantalla.
  navigator.serviceWorker.addEventListener('message', ev => { if (ev.data?.type === 'nav' && ev.data.hash) go(ev.data.hash); });
}
