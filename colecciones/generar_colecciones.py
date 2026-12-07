#!/usr/bin/env python3
"""Genera colecciones/colecciones.json para importar en Nuvio.

- Plataformas: parte de la colección actual de la última copia de seguridad
  (conf_fuengiles/collections_p1.json) y añade/actualiza la carpeta Alquiler/Compra.
- Géneros películas / Géneros series: se generan desde las tablas de abajo.

Uso:  python3 colecciones/generar_colecciones.py
Para cambiar algo, edita las tablas de CONFIGURACIÓN y vuelve a ejecutar.
"""
import copy, json, uuid
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
BACKUP = ROOT / "conf_fuengiles" / "collections_p1.json"
OUT = ROOT / "colecciones" / "colecciones.json"

# ───────────── CONFIGURACIÓN ─────────────
REGION = "ES"
VIEW_MODE = "FOLLOW_LAYOUT"          # TABBED_GRID (pestañas) | ROWS (filas) | FOLLOW_LAYOUT (diseño de inicio)
COVER = "https://raw.githubusercontent.com/ezdakit/nuvio/main/portadas/generos/"

# Plataformas (pestañas en cada género). ids de proveedor TMDB, separados por | (OR)
PLATAFORMAS = [("Netflix", "8|1796"), ("Prime Video", "119|2100"), ("Disney+", "337"),
               ("Apple TV", "350"), ("HBO Max", "1899"), ("Filmin", "63|64")]
TIENDAS = ("Alquiler/Compra", "2|3|10|35|68")  # Apple TV Store, Google Play, Amazon Video, Rakuten TV, Microsoft Store
# "Otras": otros servicios de España que no están en las plataformas ni en las tiendas
OTRAS = "149|1773|62|456|300|11|393|283|190|475|223|344|188"
# Movistar Plus, SkyShowtime, Atresplayer, Mitele, Pluto TV, MUBI, FlixOlé, Crunchyroll,
# Curiosity Stream, Docsville, Hayu, Rakuten Viki, YouTube Premium
MIN_VOTOS_TIENDAS = {"MOVIE": 50, "TV": 20}   # evita cortos y títulos residuales en Alquiler/Compra

# (nombre carpeta, géneros TMDB separados por | (OR), portada)
GENEROS_PELICULAS = [
    ("Acción y aventura", "28|12", "accion-aventura"), ("Comedia", "35", "comedia"),
    ("Drama", "18", "drama"), ("Romance", "10749", "romance"),
    ("Thriller y crimen", "53|80|9648", "thriller-crimen"), ("Terror", "27", "terror"),
    ("Ciencia ficción y fantasía", "878|14", "ciencia-ficcion-fantasia"),
    ("Animación", "16", "animacion"), ("Familia", "10751", "familia"),
    ("Documental", "99", "documental"), ("Historia y bélica", "36|10752|37", "historia-belica")]
GENEROS_SERIES = [
    ("Acción y aventura", "10759", "accion-aventura"), ("Comedia", "35", "comedia"),
    ("Drama", "18", "drama"), ("Crimen y misterio", "80|9648", "thriller-crimen"),
    ("Ciencia ficción y fantasía", "10765", "ciencia-ficcion-fantasia"),
    ("Animación", "16", "animacion"), ("Familia e infantil", "10751|10762", "familia"),
    ("Documental", "99", "documental"), ("Reality", "10764", "reality"),
    ("Bélica y política", "10768", "historia-belica")]

# Nombres de pestañas antiguos → nuevos en Plataformas
RENOMBRAR = {"Top 10 películas": "Películas más populares", "Top 10 series": "Series más populares",
             "Últimas películas añadidas": "Estrenos recientes de películas",
             "Últimas series añadidas": "Estrenos recientes de series"}
# ─────────────────────────────────────────

NS = uuid.UUID("6ba7b811-9dad-11d1-80b4-00c04fd430c8")
uid = lambda s: str(uuid.uuid5(NS, "nuvio-fuengiles/" + s))
EXCLUIR = "|".join(p for _, p in PLATAFORMAS) + "|" + TIENDAS[1]


def fuente(media, titulo, sort, **filtros):
    return {"provider": "tmdb", "tmdbSourceType": "DISCOVER", "mediaType": media, "title": titulo,
            "sortBy": sort, "filters": {"watchRegion": REGION, **filtros}}


def coleccion_generos(titulo, media, generos):
    carpetas = []
    for nombre, g, portada in generos:
        fuentes = [fuente(media, t, "popularity.desc", withGenres=g, withWatchProviders=p)
                   for t, p in PLATAFORMAS]
        fuentes.append(fuente(media, TIENDAS[0], "popularity.desc", withGenres=g,
                              withWatchProviders=TIENDAS[1], voteCountGte=MIN_VOTOS_TIENDAS[media]))
        fuentes.append(fuente(media, "Otras", "popularity.desc", withGenres=g,
                              withWatchProviders=OTRAS, withoutWatchProviders=EXCLUIR))
        carpetas.append({"id": uid(f"{titulo}/{nombre}"), "title": nombre,
                         "coverImageUrl": COVER + portada + ".png", "focusGifEnabled": False,
                         "hideTitle": False, "tileShape": "SQUARE", "catalogSources": [], "sources": fuentes})
    return {"id": uid(titulo), "title": titulo, "pinToTop": False, "focusGlowEnabled": True,
            "viewMode": VIEW_MODE, "showAllTab": True, "folders": carpetas}


def plataformas():
    actuales = json.loads(BACKUP.read_text(encoding="utf-8"))[0]["collections_json"]
    plat = copy.deepcopy(next(c for c in actuales if c["title"] == "Plataformas"))
    plat["viewMode"] = VIEW_MODE
    for f in plat["folders"]:
        for s in f["sources"]:
            s["title"] = RENOMBRAR.get(s["title"], s["title"])
    otras = [f for f in plat["folders"] if f["title"] not in ("Alquiler o compra", TIENDAS[0])]
    base = copy.deepcopy(otras[0])  # misma estructura de pestañas que Netflix
    for s in base["sources"]:
        fl = s["filters"]
        fl["withWatchProviders"] = TIENDAS[1]
        if not s["sortBy"].startswith("vote_average"):
            fl["voteCountGte"] = max(fl.get("voteCountGte") or 0, MIN_VOTOS_TIENDAS[s["mediaType"]])
    base.update(id=uid("Plataformas/Alquiler o compra"), title=TIENDAS[0], coverEmoji="🛒")
    base.pop("coverImageUrl", None)
    plat["folders"] = otras + [base]
    return plat


if __name__ == "__main__":
    res = [plataformas(), coleccion_generos("Géneros películas", "MOVIE", GENEROS_PELICULAS),
           coleccion_generos("Géneros series", "TV", GENEROS_SERIES)]
    OUT.write_text(json.dumps(res, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    for c in res:
        print(f"{c['title']}: {len(c['folders'])} carpetas, "
              f"{sum(len(f['sources']) for f in c['folders'])} catálogos")
