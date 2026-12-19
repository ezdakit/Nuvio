#!/usr/bin/env python3
"""Deja el historial y el progreso de Nuvio con IDs de IMDb (tt…), como Cinemeta.

Deshace lo que hizo "Unificar vistos" (que copió cada visto al otro ID y dejó el
historial duplicado) y pasa a tt… lo que se guardó con tmdb:… desde el addon de
TMDB:

1. Historial (watched_items): por cada registro tmdb:…, se asegura de que existe
   el mismo registro (temporada/episodio) con el tt… equivalente (si falta, lo
   añade con la misma fecha) y después borra el tmdb:….
2. Progreso (watch_progress): igual, por progress_key. Si ya hay entrada tt… más
   reciente o igual, solo se borra la tmdb:…; si no, se guarda con tt… y se borra
   la tmdb:….

Lo que no tiene equivalente en IMDb se deja como está. No toca la biblioteca.
Antes de borrar relee Nuvio y comprueba que los tt… están; si falta alguno, no
borra nada de ese perfil.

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
CLIENT_ID = "github-reparar-vistos"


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


def pull(hdr, p):
    watched = rpc(hdr, "sync_pull_watched_items",
                  {"p_profile_id": p, "p_page": 1, "p_page_size": 10000}) or []
    progress = rpc(hdr, "sync_pull_watch_progress",
                   {"p_profile_id": p, "p_since_last_watched": 0, "p_limit": 10000}) or []
    return watched, progress


def wkey(x):
    return (x.get("content_id"), x.get("season"), x.get("episode"))


def pkey(cid, season, episode):
    return f"{cid}_s{season}e{episode}" if season is not None and episode is not None else cid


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

    data = {p: pull(hdr, p) for p in profiles}

    # --- tmdb:… -> tt… ---
    to_tt = {}  # (tipo, tmdb:…) -> tt…
    for watched, progress in data.values():
        for x in progress:
            cid, vid = x.get("content_id", ""), x.get("video_id") or ""
            if cid.startswith("tmdb:") and vid.startswith("tt") and x.get("content_type") == "series":
                to_tt[("series", cid)] = vid.split(":")[0]
    needed = set()
    for watched, progress in data.values():
        for x in watched + progress:
            k = (x.get("content_type"), x.get("content_id", ""))
            if k[1].startswith("tmdb:") and k not in to_tt:
                needed.add(k)
    print(f"IDs tmdb a buscar en TMDB: {len(needed)}")
    sin_par = []
    for ctype, cid in sorted(needed):
        kind = "tv" if ctype == "series" else "movie"
        try:
            r = http("GET", f"{TMDB}/{kind}/{cid.split(':', 1)[1]}/external_ids?" +
                     urllib.parse.urlencode({"api_key": tmdb_key}))
            tt = (r or {}).get("imdb_id") or None
        except RuntimeError as e:
            print(f"::warning::{cid}: {e}")
            tt = None
        if tt and tt.startswith("tt"):
            to_tt[(ctype, cid)] = tt
        else:
            sin_par.append(f"{cid} ({ctype})")
        time.sleep(0.05)
    if sin_par:
        print(f"Sin ID de IMDb, se dejan como están ({len(sin_par)}): {', '.join(sin_par)}")

    informe = {}
    total_borrar = 0
    for p in profiles:
        watched, progress = data[p]
        have_w = {wkey(x) for x in watched}
        have_p = {x.get("progress_key"): x for x in progress}

        w_push, w_del, p_push, p_del = {}, [], {}, []
        for x in watched:
            tt = to_tt.get((x.get("content_type"), x.get("content_id")))
            if not tt:
                continue
            k = (tt, x.get("season"), x.get("episode"))
            if k not in have_w and k not in w_push:
                item = {"content_id": tt, "content_type": x.get("content_type"),
                        "title": x.get("title"), "season": x.get("season"),
                        "episode": x.get("episode"), "watched_at": x.get("watched_at")}
                w_push[k] = item
            dk = {"content_id": x["content_id"]}
            if x.get("season") is not None:
                dk["season"] = x["season"]
            if x.get("episode") is not None:
                dk["episode"] = x["episode"]
            w_del.append(dk)

        for x in progress:
            tt = to_tt.get((x.get("content_type"), x.get("content_id")))
            if not tt:
                continue
            nk = pkey(tt, x.get("season"), x.get("episode"))
            cur = have_p.get(nk)
            if (cur is None or (cur.get("last_watched") or 0) < (x.get("last_watched") or 0)) and nk not in p_push:
                vid = x.get("video_id") or ""
                if vid.startswith("tmdb:"):
                    vid = tt + vid[len(x["content_id"]):]
                e = {"content_id": tt, "content_type": x.get("content_type"), "video_id": vid or tt,
                     "position": x.get("position"), "duration": x.get("duration"),
                     "last_watched": x.get("last_watched"), "progress_key": nk}
                if x.get("season") is not None:
                    e["season"] = x["season"]
                if x.get("episode") is not None:
                    e["episode"] = x["episode"]
                p_push[nk] = e
            p_del.append(x["progress_key"])

        informe[p] = {"historial_añadir_tt": list(w_push.values()), "historial_borrar_tmdb": w_del,
                      "progreso_guardar_tt": list(p_push.values()), "progreso_borrar_tmdb": p_del}
        total_borrar += len(w_del) + len(p_del)

        print(f"\n===== Perfil {p}: {len(watched)} vistos, {len(progress)} en progreso =====")
        print(f"  Historial: añadir {len(w_push)} con tt…, borrar {len(w_del)} con tmdb:…")
        print(f"  Progreso:  guardar {len(p_push)} con tt…, borrar {len(p_del)} con tmdb:…")
        titulos = {}
        for x in watched:
            tt = to_tt.get((x.get("content_type"), x.get("content_id")))
            if tt:
                t = titulos.setdefault((x["content_id"], tt), [x.get("title") or "?", 0])
                t[1] += 1
        for (src, tt), (title, n) in sorted(titulos.items(), key=lambda kv: kv[1][0].lower()):
            print(f"    {title}: {src} -> {tt} ({n} registro{'s' if n != 1 else ''})")
        print(f"  Quedarán {len(watched) - len(w_del) + len(w_push)} vistos "
              f"y {len(progress) - len(p_del) + len(p_push)} en progreso.")

        if not (w_push or w_del or p_push or p_del):
            continue
        if DRY_RUN:
            print("  DRY RUN: no se escribe nada")
            continue

        items = list(w_push.values())
        for i in range(0, len(items), 500):
            rpc(hdr, "sync_push_watched_items", {"p_profile_id": p, "p_items": items[i:i + 500]})
        entries = list(p_push.values())
        for i in range(0, len(entries), 500):
            rpc(hdr, "sync_push_watch_progress", {"p_profile_id": p, "p_entries": entries[i:i + 500]})

        # Comprobar que todo lo tt… necesario está antes de borrar nada
        watched2, progress2 = pull(hdr, p)
        have_w2 = {wkey(x) for x in watched2}
        have_p2 = {x.get("progress_key") for x in progress2}
        falta_w = [k for k in w_push if k not in have_w2]
        falta_p = [k for k in p_push if k not in have_p2]
        if falta_w or falta_p:
            print(f"::error::Perfil {p}: tras guardar faltan {len(falta_w)} vistos y {len(falta_p)} "
                  f"progresos con tt…. No se borra nada en este perfil.")
            continue

        for i in range(0, len(w_del), 500):
            rpc(hdr, "sync_delete_watched_items",
                {"p_profile_id": p, "p_origin_client_id": CLIENT_ID, "p_keys": w_del[i:i + 500]})
        for i in range(0, len(p_del), 500):
            rpc(hdr, "sync_delete_watch_progress",
                {"p_profile_id": p, "p_origin_client_id": CLIENT_ID, "p_keys": p_del[i:i + 500]})

        watched3, progress3 = pull(hdr, p)
        quedan = [x for x in watched3 if (x.get("content_type"), x.get("content_id")) in to_tt]
        quedan_p = [x for x in progress3 if (x.get("content_type"), x.get("content_id")) in to_tt]
        tt_antes = {wkey(x) for x in watched2 if not x["content_id"].startswith("tmdb:")}
        tt_despues = {wkey(x) for x in watched3}
        perdidos = tt_antes - tt_despues
        print(f"  OK: ahora {len(watched3)} vistos y {len(progress3)} en progreso; "
              f"quedan con tmdb:… convertible {len(quedan)} vistos y {len(quedan_p)} progresos")
        if perdidos:
            print(f"::error::Perfil {p}: han desaparecido {len(perdidos)} vistos con tt…; se vuelven a guardar.")
            back = [x for x in watched2 if wkey(x) in perdidos]
            rpc(hdr, "sync_push_watched_items", {"p_profile_id": p, "p_items": [
                {k: x.get(k) for k in ("content_id", "content_type", "title", "season", "episode", "watched_at")}
                for x in back]})

    os.makedirs(OUT_DIR, exist_ok=True)
    with open(os.path.join(OUT_DIR, "reparacion.json"), "w") as f:
        json.dump({str(k): v for k, v in informe.items()}, f, ensure_ascii=False, indent=1)

    print(f"\nTotal: {total_borrar} registros tmdb:… " +
          ("por borrar (simulación, Nuvio no se ha modificado)." if DRY_RUN else "procesados."))


if __name__ == "__main__":
    main()
