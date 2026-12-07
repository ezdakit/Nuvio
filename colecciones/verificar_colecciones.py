#!/usr/bin/env python3
"""Lanza contra TMDB cada catálogo de colecciones/colecciones.json, igual que lo hace Nuvio,
y escribe colecciones/verificacion.md con lo que devuelve y los posibles problemas.

Uso:  TMDB_API_KEY=... python3 colecciones/verificar_colecciones.py
(la clave puede ser la v3 de 32 caracteres o el token de lectura v4)
"""
import datetime, json, os, sys, time, urllib.parse, urllib.request
from pathlib import Path

DIR = Path(__file__).resolve().parent
KEY = os.environ.get("TMDB_API_KEY", "").strip()
LANG = "es-ES"
TOP = 10            # títulos que se revisan de cada catálogo
MIN_TOTAL = 20      # menos resultados que esto = "pocos"
MIN_MINUTOS = 40    # películas más cortas = "corto"
MIN_VOTOS = 5       # menos votos = "sin votos"
HOY = datetime.date.today().isoformat()

if not KEY:
    sys.exit("Falta TMDB_API_KEY")


def get(path, **params):
    headers = {"accept": "application/json"}
    if KEY.startswith("eyJ"):
        headers["Authorization"] = "Bearer " + KEY
    else:
        params["api_key"] = KEY
    url = "https://api.themoviedb.org/3" + path + "?" + urllib.parse.urlencode(
        {k: v for k, v in params.items() if v not in (None, "")})
    for intento in range(4):
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers=headers), timeout=30) as r:
                return json.load(r)
        except urllib.error.HTTPError as e:
            if e.code == 429 or e.code >= 500:
                time.sleep(2 + intento * 2); continue
            raise
        except urllib.error.URLError:
            time.sleep(2 + intento * 2)
    raise RuntimeError("TMDB no responde: " + path)


def discover(s):
    f, movie = s["filters"], s["mediaType"] == "MOVIE"
    prov = f.get("withWatchProviders")
    p = {"language": LANG, "page": 1, "sort_by": s["sortBy"],
         "vote_count.gte": f.get("voteCountGte"), "with_genres": f.get("withGenres"),
         "without_genres": f.get("withoutGenres"), "vote_average.gte": f.get("voteAverageGte"),
         "with_watch_providers": prov, "without_watch_providers": f.get("withoutWatchProviders"),
         "with_watch_monetization_types": "flatrate|free|ads|rent|buy" if prov else None,
         "watch_region": (f.get("watchRegion") or "US") if (prov or f.get("withoutWatchProviders")) else None}
    if movie:
        p["primary_release_date.gte"] = f.get("releaseDateGte"); p["primary_release_date.lte"] = f.get("releaseDateLte")
    else:
        p["first_air_date.gte"] = f.get("releaseDateGte"); p["first_air_date.lte"] = f.get("releaseDateLte")
    return get("/discover/" + ("movie" if movie else "tv"), **p)


duraciones = {}


def duracion(mid):
    if mid not in duraciones:
        duraciones[mid] = get(f"/movie/{mid}", language=LANG).get("runtime") or 0
    return duraciones[mid]


colecciones = json.loads((DIR / "colecciones.json").read_text(encoding="utf-8"))
problemas, detalle, n = [], [], 0
for c in colecciones:
    detalle.append(f"\n## {c['title']}\n")
    for carpeta in c["folders"]:
        detalle.append(f"\n### {carpeta['title']}\n")
        for s in carpeta["sources"]:
            n += 1
            ruta = f"{c['title']} › {carpeta['title']} › {s['title']}"
            try:
                r = discover(s)
            except Exception as e:  # noqa: BLE001
                problemas.append(f"| {ruta} | ERROR | {e} |"); detalle.append(f"- **{s['title']}**: ERROR {e}"); continue
            total, items = r.get("total_results", 0), r.get("results", [])[:TOP]
            avisos = []
            if total == 0:
                avisos.append("vacío")
            elif total < MIN_TOTAL:
                avisos.append(f"solo {total} resultados")
            titulos = []
            for it in items:
                nombre = it.get("title") or it.get("name") or "?"
                fecha = it.get("release_date") or it.get("first_air_date") or ""
                marca = []
                if s["mediaType"] == "MOVIE":
                    m = duracion(it["id"])
                    if 0 < m < MIN_MINUTOS:
                        marca.append(f"{m} min")
                if (it.get("vote_count") or 0) < MIN_VOTOS:
                    marca.append(f"{it.get('vote_count', 0)} votos")
                if fecha and fecha > HOY:
                    marca.append("sin estrenar")
                if marca:
                    avisos.append(f"«{nombre}» ({', '.join(marca)})")
                titulos.append(f"{nombre} ({fecha[:4] or '?'})" + (" ⚠️" if marca else ""))
            if avisos:
                problemas.append(f"| {ruta} | {total} | {'; '.join(avisos)} |")
            detalle.append(f"- **{s['title']}** · {total} resultados: " + ", ".join(titulos))
            time.sleep(0.05)

informe = [f"# Verificación de colecciones contra TMDB",
           f"\nGenerado el {datetime.datetime.now(datetime.timezone.utc):%Y-%m-%d %H:%M} UTC · {n} catálogos · idioma {LANG}.",
           f"Se revisan los {TOP} primeros títulos de cada catálogo (lo que se ve al abrirlo).",
           f"Avisos: vacío, menos de {MIN_TOTAL} resultados, películas de menos de {MIN_MINUTOS} min, "
           f"títulos con menos de {MIN_VOTOS} votos o sin estrenar.\n",
           f"## Avisos ({len(problemas)} catálogos)\n"]
informe += (["| Catálogo | Resultados | Aviso |", "|---|---|---|"] + problemas) if problemas else ["Ninguno."]
informe += ["\n---\n# Detalle"] + detalle
(DIR / "verificacion.md").write_text("\n".join(informe) + "\n", encoding="utf-8")
print(f"{n} catálogos revisados, {len(problemas)} con avisos")
