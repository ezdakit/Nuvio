#!/usr/bin/env python3
"""Genera colecciones/colecciones.json para importar en Nuvio.

Este script es la única fuente de verdad de las colecciones Plataformas,
Géneros películas y Géneros series. Para cambiar algo, edita las tablas de
CONFIGURACIÓN, ejecuta el script e importa el JSON en Nuvio.
Los cambios hechos a mano en la app se pierden al reimportar.

Uso:  python3 colecciones/generar_colecciones.py
"""
import json, uuid
from pathlib import Path

OUT = Path(__file__).resolve().parent / "colecciones.json"

# ═════════════════════════ CONFIGURACIÓN ═════════════════════════
REGION = "ES"
VIEW_MODE = "FOLLOW_LAYOUT"   # TABBED_GRID (pestañas) | ROWS (filas) | FOLLOW_LAYOUT (diseño de inicio)
SHOW_ALL_TAB = True
LOGO = "https://image.tmdb.org/t/p/original/"
PORTADA_GENERO = "https://raw.githubusercontent.com/ezdakit/nuvio/main/portadas/generos/"

# Plataformas: (nombre, ids de proveedor TMDB separados por | (OR), logo TMDB, id fijo de carpeta)
# El id fijo hace que al reimportar se sustituya la carpeta en vez de duplicarse.
PLATAFORMAS = [
    ("Netflix",     "8|1796",   "rK1KljqmbvO9HQa1PBFLILWah72.png", "3669799e-334b-5206-946e-2120539ed19d"),
    ("Prime Video", "119|2100", "gMZdpavHmxFNnLpMHwVxfqeux2g.png", "85b3531c-5147-5d0d-9f97-e63f3bcf3c8f"),
    ("Disney+",     "337",      "5eZ872CghnHFLB1j8grszbrx0dx.png", "f01de70b-0c2a-5e53-907f-7b12197d5edc"),
    ("Apple TV",    "350",      "v9SnyvYt0U3KGgBH3Sbh3z4yODe.png", "af8350a3-1b88-5602-8bb0-5efa3ffda27e"),
    ("HBO Max",     "1899",     "skypuy7SXuugIQeYg0IglmzoKaS.png", "f41a89ea-bfa4-5df7-9d7e-3a42b9dfba64"),
    ("Filmin",      "63|64",    "pQ3G3Ts5SWjy3Ds4Y6QZWoZFAKJ.png", "98c68cd8-3a93-51fa-9849-84501031f38e"),
]
# Tiendas de alquiler/compra: Apple TV Store, Google Play, Amazon Video, Rakuten TV, Microsoft Store
TIENDAS = ("Alquiler/Compra", "2|3|10|35|68", "🛒", "704e4ace-b741-529b-b18f-4bb9c454addf")
MIN_VOTOS_TIENDAS = {"MOVIE": 50, "TV": 20}   # evita cortos y títulos residuales en las tiendas
# Primera fila de cada género con todo lo disponible en España (plataformas, tiendas y "Otras"),
# sin separar por servicio. Pon None para quitarla.
FILA_TODAS = "Lo más popular"
MIN_VOTOS_GENEROS = 10                        # mínimo en las pestañas de plataformas y "Otras" de los géneros
# "Otras" (solo en géneros): otros servicios de España que no estén en las plataformas ni en las tiendas:
# Movistar Plus, SkyShowtime, Atresplayer, Mitele, Pluto TV, MUBI, FlixOlé, Crunchyroll,
# Curiosity Stream, Docsville, Hayu, Rakuten Viki, YouTube Premium
OTRAS = "149|1773|62|456|300|11|393|283|190|475|223|344|188"

# Pestañas de cada carpeta de Plataformas: (título, tipo, orden, mínimo de votos)
PESTANAS_PLATAFORMA = [
    ("Estrenos recientes de películas", "MOVIE", "primary_release_date.desc", 10),
    ("Estrenos recientes de series",    "TV",    "first_air_date.desc",       10),
    ("Películas más populares",         "MOVIE", "popularity.desc",           None),
    ("Series más populares",            "TV",    "popularity.desc",           None),
    ("Películas mejor valoradas",       "MOVIE", "vote_average.desc",         300),
    ("Series mejor valoradas",          "TV",    "vote_average.desc",         150),
]

# Géneros: (nombre de carpeta, géneros TMDB separados por | (OR), portada)
GENEROS_PELICULAS = [
    ("Acción y aventura", "28|12", "accion-aventura"), ("Comedia", "35", "comedia"),
    ("Drama", "18", "drama"), ("Romance", "10749", "romance"),
    ("Thriller y crimen", "53|80|9648", "thriller-crimen"), ("Terror", "27", "terror"),
    ("Ciencia ficción y fantasía", "878|14", "ciencia-ficcion-fantasia"),
    ("Animación", "16", "animacion"), ("Familia", "10751", "familia"),
    ("Documental", "99", "documental"), ("Historia y bélica", "36|10752|37", "historia-belica"),
]
GENEROS_SERIES = [
    ("Acción y aventura", "10759", "accion-aventura"), ("Comedia", "35", "comedia"),
    ("Drama", "18", "drama"), ("Crimen y misterio", "80|9648", "thriller-crimen"),
    ("Ciencia ficción y fantasía", "10765", "ciencia-ficcion-fantasia"),
    ("Animación", "16", "animacion"), ("Familia e infantil", "10751|10762", "familia"),
    ("Documental", "99", "documental"), ("Reality", "10764", "reality"),
    ("Bélica y política", "10768", "historia-belica"),
]

# Ids fijos de las colecciones (no cambiar, o se duplicarán al importar)
ID_PLATAFORMAS = "ca5a537c-0824-5184-9e71-965ebfe44469"
# ═════════════════════════════════════════════════════════════════

NS = uuid.UUID("6ba7b811-9dad-11d1-80b4-00c04fd430c8")
uid = lambda s: str(uuid.uuid5(NS, "nuvio-fuengiles/" + s))
EXCLUIR = "|".join(p[1] for p in PLATAFORMAS) + "|" + TIENDAS[1]
TODOS = EXCLUIR + "|" + OTRAS


def fuente(media, titulo, orden, **filtros):
    filtros = {k: v for k, v in filtros.items() if v is not None}
    return {"provider": "tmdb", "tmdbSourceType": "DISCOVER", "mediaType": media, "title": titulo,
            "sortBy": orden, "filters": {"watchRegion": REGION, **filtros}}


def carpeta(id_, titulo, fuentes, logo=None, emoji=None):
    c = {"id": id_, "title": titulo, "focusGifEnabled": False, "hideTitle": False,
         "tileShape": "SQUARE", "catalogSources": [], "sources": fuentes}
    if logo:
        c["coverImageUrl"] = logo
    if emoji:
        c["coverEmoji"] = emoji
    return c


def coleccion(id_, titulo, carpetas):
    return {"id": id_, "title": titulo, "pinToTop": False, "focusGlowEnabled": True,
            "viewMode": VIEW_MODE, "showAllTab": SHOW_ALL_TAB, "folders": carpetas}


def plataformas():
    def pestanas(proveedores, min_votos=None):
        res = []
        for titulo, media, orden, votos in PESTANAS_PLATAFORMA:
            if min_votos and not orden.startswith("vote_average"):
                votos = max(votos or 0, min_votos[media])
            res.append(fuente(media, titulo, orden, voteCountGte=votos, withWatchProviders=proveedores))
        return res

    carpetas = [carpeta(id_, nombre, pestanas(prov), logo=LOGO + logo)
                for nombre, prov, logo, id_ in PLATAFORMAS]
    nombre, prov, emoji, id_ = TIENDAS
    carpetas.append(carpeta(id_, nombre, pestanas(prov, MIN_VOTOS_TIENDAS), emoji=emoji))
    return coleccion(ID_PLATAFORMAS, "Plataformas", carpetas)


def generos(titulo, media, tabla):
    carpetas = []
    for nombre, g, portada in tabla:
        fuentes = []
        if FILA_TODAS:
            fuentes.append(fuente(media, FILA_TODAS, "popularity.desc", withGenres=g,
                                  withWatchProviders=TODOS, voteCountGte=MIN_VOTOS_GENEROS))
        fuentes += [fuente(media, plat, "popularity.desc", withGenres=g, withWatchProviders=prov,
                          voteCountGte=MIN_VOTOS_GENEROS)
                   for plat, prov, _, _ in PLATAFORMAS]
        fuentes.append(fuente(media, TIENDAS[0], "popularity.desc", withGenres=g,
                              withWatchProviders=TIENDAS[1], voteCountGte=MIN_VOTOS_TIENDAS[media]))
        fuentes.append(fuente(media, "Otras", "popularity.desc", withGenres=g,
                              withWatchProviders=OTRAS, withoutWatchProviders=EXCLUIR,
                              voteCountGte=MIN_VOTOS_GENEROS))
        carpetas.append(carpeta(uid(f"{titulo}/{nombre}"), nombre, fuentes,
                                logo=PORTADA_GENERO + portada + ".png"))
    return coleccion(uid(titulo), titulo, carpetas)


if __name__ == "__main__":
    res = [plataformas(),
           generos("Géneros películas", "MOVIE", GENEROS_PELICULAS),
           generos("Géneros series", "TV", GENEROS_SERIES)]
    OUT.write_text(json.dumps(res, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    for c in res:
        print(f"{c['title']}: {len(c['folders'])} carpetas, "
              f"{sum(len(f['sources']) for f in c['folders'])} catálogos")
