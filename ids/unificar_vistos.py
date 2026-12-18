#!/usr/bin/env python3
"""Unifica los episodios y películas vistos entre los IDs de IMDb y de TMDB.

Nuvio guarda lo visto con el ID de la ficha desde la que se abrió el título:
`tt…` (IMDb) si venía de Cinemeta, de la biblioteca antigua o de un catálogo
con IDs de IMDb, y `tmdb:…` si venía del addon de TMDB. La ficha de una serie
solo marca como vistos los episodios que llevan su mismo ID, así que el mismo
título puede salir a medias según desde dónde se abra.

Este script copia cada registro de "visto" al otro ID del mismo título, para que
se vea marcado desde cualquier ficha. Solo añade registros: no borra ni cambia
nada de lo que ya hay, ni toca el progreso ni la biblioteca.

Variables de entorno: NUVIO_URL, NUVIO_EMAIL, NUVIO_PASSWORD,
NUVIO_PUBLISHABLE_KEY, DRY_RUN ("true"/"false"), PROFILES ("todos" o "1,2"),
OUT_DIR (carpeta para el informe).
"""
import json
import os
import sys
import time
import urllib.error
import urllib.parse
import urllib.request

NUVIO_URL = os.environ.get("NUVIO_URL", "https://api.nuvio.tv").rstrip("/")
APIKEY = os.environ["NUVIO_PUBLISHABLE_KEY"]
DRY_RUN = os.environ.get("DRY_RUN", "true") != "false"
PROFILES = os.environ.get("PROFILES", "todos").strip()
OUT_DIR = os.environ.get("OUT_DIR", ".")
TMDB = "https://api.themoviedb.org/3"


def http(method, url, body=None, headers=None, tries=4):
    data = json.dumps(body).encode() if body is not None else None
    for i in range(tries):
        req = urllib.request.Request(url, data=data, method=method, headers=headers or {})
        try:
            with urllib.request.urlopen(req, timeout=30) as r:
                raw = r.read()
                return json.loads(raw) if raw else None
        except urllib.error.HTTPError as e:
            if e.code in (429, 500, 502, 503, 504) and i < tries - 1:
                time.sleep(2 ** i)
                continue
            msg = e.read()[:300].decode(errors="replace")
            raise RuntimeError(f"{method} {url.split('?')[0]} -> HTTP {e.code}: {msg}") from None
        except urllib.error.URLError:
            if i < tries - 1:
                time.sleep(2 ** i)
                continue
            raise


def login():
    r = http("POST", f"{NUVIO_URL}/auth/v1/token?grant_type=password",
             {"email": os.environ["NUVIO_EMAIL"], "password": os.environ["NUVIO_PASSWORD"]},
             {"apikey": APIKEY, "Content-Type": "application/json"})
    token = (r or {}).get("access_token")
    if not token:
        sys.exit("::error::Login fallido")
    print(f"::add-mask::{token}")
    return {"apikey": APIKEY, "Authorization": f"Bearer {token}", "Content-Type": "application/json"}


def rpc(hdr, name, args):
    return http("POST", f"{NUVIO_URL}/rest/v1/rpc/{name}", args, hdr)


def main():
    hdr = login()

    profiles = sorted({p["profile_index"] for p in rpc(hdr, "sync_pull_profiles", {})})
    if PROFILES not in ("todos", "TODOS", "all"):
        wanted = {int(x) for x in PROFILES.split(",") if x.strip()}
        profiles = [p for p in profiles if p in wanted]
    if not profiles:
        sys.exit("::error::Ninguno de los perfiles indicados existe.")
    print("Perfiles: " + ",".join(map(str, profiles)))

    creds = rpc(hdr, "sync_pull_provider_credentials", {"p_profile_id": 1}) or []
    tmdb_key = next((c.get("credential_json", {}).get("api_key") for c in creds
                     if c.get("provider") == "tmdb"), "") or ""
    if not tmdb_key:
        sys.exit("::error::El perfil principal no tiene clave de TMDB en Nuvio.")
    print(f"::add-mask::{tmdb_key}")

    data = {}
    for p in profiles:
        watched = rpc(hdr, "sync_pull_watched_items",
                      {"p_profile_id": p, "p_page": 1, "p_page_size": 10000}) or []
        progress = rpc(hdr, "sync_pull_watch_progress",
                       {"p_profile_id": p, "p_since_last_watched": 0, "p_limit": 10000}) or []
        data[p] = (watched, progress)

    # --- Pares tt <-> tmdb ---
    # (tipo, id) -> otro id. tipo es "movie" o "series", como en Nuvio.
    alt = {}

    def pair(ctype, a, b):
        alt[(ctype, a)] = b
        alt[(ctype, b)] = a

    # 1) Gratis: el progreso de series guardado con tmdb lleva el tt en video_id
    for watched, progress in data.values():
        for x in progress:
            cid, vid = x.get("content_id", ""), x.get("video_id") or ""
            if cid.startswith("tmdb:") and vid.startswith("tt") and ":" in vid:
                pair(x.get("content_type"), cid, vid.split(":")[0])

    # 2) El resto, preguntando a TMDB
    needed = set()
    for watched, _ in data.values():
        for x in watched:
            key = (x.get("content_type"), x.get("content_id", ""))
            if key not in alt and (key[1].startswith("tt") or key[1].startswith("tmdb:")):
                needed.add(key)
    print(f"IDs a buscar en TMDB: {len(needed)}")
    sin_par = []
    for ctype, cid in sorted(needed):
        kind = "tv" if ctype == "series" else "movie"
        try:
            if cid.startswith("tt"):
                r = http("GET", f"{TMDB}/find/{cid}?" + urllib.parse.urlencode(
                    {"api_key": tmdb_key, "external_source": "imdb_id"}))
                res = r.get("tv_results" if kind == "tv" else "movie_results") or []
                other = f"tmdb:{res[0]['id']}" if res else None
            else:
                r = http("GET", f"{TMDB}/{kind}/{cid.split(':', 1)[1]}/external_ids?" +
                         urllib.parse.urlencode({"api_key": tmdb_key}))
                other = r.get("imdb_id") or None
        except RuntimeError as e:
            print(f"::warning::{cid}: {e}")
            other = None
        if other:
            pair(ctype, cid, other)
        else:
            sin_par.append(cid)
        time.sleep(0.05)
    if sin_par:
        print(f"Sin equivalente en TMDB/IMDb ({len(sin_par)}): {', '.join(sin_par)}")

    # --- Registros que faltan en el otro ID ---
    informe = {}
    total = 0
    for p in profiles:
        watched, _ = data[p]
        have = {(x.get("content_id"), x.get("season"), x.get("episode")) for x in watched}
        nuevos = {}
        for x in watched:
            other = alt.get((x.get("content_type"), x.get("content_id")))
            if not other:
                continue
            k = (other, x.get("season"), x.get("episode"))
            if k in have or k in nuevos:
                continue
            item = {"content_id": other, "content_type": x.get("content_type"),
                    "title": x.get("title"), "season": x.get("season"),
                    "episode": x.get("episode"), "watched_at": x.get("watched_at")}
            nuevos[k] = {kk: v for kk, v in item.items() if v is not None}
        items = list(nuevos.values())
        informe[p] = items
        total += len(items)

        print(f"\n===== Perfil {p}: {len(watched)} vistos, {len(items)} por copiar al otro ID =====")
        # Agrupado por título (algunos registros llevan el nombre del episodio)
        nombre = {x.get("content_id"): x.get("title") for x in watched
                  if x.get("season") is None and x.get("title")}
        resumen = {}
        for it in items:
            src = alt[(it["content_type"], it["content_id"])]
            r = resumen.setdefault((src, it["content_id"]), {"t": [], "eps": [], "type": it["content_type"]})
            r["t"].append(it.get("title") or "?")
            if it.get("season") is not None:
                r["eps"].append(f"T{it['season']}E{it['episode']}")
        for (src, dst), r in sorted(resumen.items(), key=lambda kv: min(kv[1]["t"]).lower()):
            title = nombre.get(src) or (min(r["t"], key=lambda t: (len(t), t)) if len(set(r["t"])) > 1 else r["t"][0])
            if r["eps"]:
                extra = ", ".join(sorted(r["eps"], key=lambda e: tuple(map(int, e[1:].split("E")))))
            else:
                extra = "película" if r["type"] == "movie" else "serie entera"
            print(f"  {title}: {src} -> {dst}  ({extra})")

        if not items:
            continue
        if DRY_RUN:
            print("  DRY RUN: no se escribe nada")
            continue
        for i in range(0, len(items), 500):
            rpc(hdr, "sync_push_watched_items", {"p_profile_id": p, "p_items": items[i:i + 500]})
        print(f"  OK: {len(items)} registros añadidos")

    os.makedirs(OUT_DIR, exist_ok=True)
    with open(os.path.join(OUT_DIR, "por_copiar.json"), "w") as f:
        json.dump({str(k): v for k, v in informe.items()}, f, ensure_ascii=False, indent=1)
    with open(os.path.join(OUT_DIR, "pares_ids.json"), "w") as f:
        json.dump(sorted({tuple(sorted((k[1], v))) for k, v in alt.items()}), f, indent=1)

    print(f"\nTotal: {total} registros " + ("por copiar (simulación, Nuvio no se ha modificado)."
                                          if DRY_RUN else "copiados."))


if __name__ == "__main__":
    main()
