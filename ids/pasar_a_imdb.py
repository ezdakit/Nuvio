#!/usr/bin/env python3
"""Pasa a IDs de IMDb (tt…) el progreso y la biblioteca guardados con IDs de TMDB.

Con Cinemeta como addon de fichas, todo debería ir con IDs de IMDb. Lo que se
guardó con `tmdb:` mientras se usó el addon de TMDB hace que «Continuar viendo»
y la biblioteca abran la ficha con el ID de TMDB y lo siguiente se vuelva a
guardar con `tmdb:`. Este script, por cada entrada con `tmdb:` que tenga
equivalente en IMDb:
  1. la vuelve a crear con el ID `tt…` (si ya existe una con `tt` más reciente,
     no la pisa), y
  2. borra la entrada con `tmdb:`.

No toca el historial de vistos (eso es unificar_vistos.py).

Variables de entorno: NUVIO_URL, NUVIO_EMAIL, NUVIO_PASSWORD,
NUVIO_PUBLISHABLE_KEY, DRY_RUN, PROFILES, OUT_DIR.
"""
import json
import os
import sys
import time
import urllib.parse

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from unificar_vistos import NUVIO_URL, http, login, rpc  # noqa: E402

DRY_RUN = os.environ.get("DRY_RUN", "true") != "false"
PROFILES = os.environ.get("PROFILES", "todos").strip()
OUT_DIR = os.environ.get("OUT_DIR", ".")
TMDB = "https://api.themoviedb.org/3"

LIB_FIELDS = ("content_type", "name", "poster", "poster_shape", "background", "description",
              "release_info", "imdb_rating", "genres", "addon_base_url", "added_at", "logo")
PROG_FIELDS = ("content_type", "season", "episode", "position", "duration", "last_watched")


def rpc_args(hdr, name):
    """Parámetros que acepta una función RPC, según el OpenAPI del servidor."""
    spec = http("GET", f"{NUVIO_URL}/rest/v1/", None, hdr) or {}
    post = (spec.get("paths", {}).get(f"/rpc/{name}") or {}).get("post") or {}
    for p in post.get("parameters", []):
        if p.get("in") == "body":
            sch = p.get("schema") or {}
            if "$ref" in sch:
                sch = spec.get("definitions", {}).get(sch["$ref"].split("/")[-1], {})
            return {"properties": sch.get("properties", {}), "required": sch.get("required", [])}
    return None


def main():
    hdr = login()
    for name in ("sync_delete_watch_progress", "sync_delete_library_items"):
        print(f"Firma de {name}: {json.dumps(rpc_args(hdr, name), ensure_ascii=False)}")

    profiles = sorted({p["profile_index"] for p in rpc(hdr, "sync_pull_profiles", {})})
    if PROFILES not in ("todos", "TODOS", "all"):
        wanted = {int(x) for x in PROFILES.split(",") if x.strip()}
        profiles = [p for p in profiles if p in wanted]
    if not profiles:
        sys.exit("::error::Ninguno de los perfiles indicados existe.")

    creds = rpc(hdr, "sync_pull_provider_credentials", {"p_profile_id": 1}) or []
    tmdb_key = next((c.get("credential_json", {}).get("api_key") for c in creds
                     if c.get("provider") == "tmdb"), "") or ""
    if tmdb_key:
        print(f"::add-mask::{tmdb_key}")

    imdb_cache = {}

    def to_imdb(ctype, cid, video_id=""):
        if video_id.startswith("tt"):
            return video_id.split(":")[0]
        key = (ctype, cid)
        if key not in imdb_cache:
            other = None
            if tmdb_key:
                kind = "tv" if ctype == "series" else "movie"
                try:
                    r = http("GET", f"{TMDB}/{kind}/{cid.split(':', 1)[1]}/external_ids?" +
                             urllib.parse.urlencode({"api_key": tmdb_key}))
                    other = (r or {}).get("imdb_id") or None
                except RuntimeError as e:
                    print(f"::warning::{cid}: {e}")
                time.sleep(0.05)
            imdb_cache[key] = other
        return imdb_cache[key]

    plan = {}
    for p in profiles:
        progress = rpc(hdr, "sync_pull_watch_progress",
                       {"p_profile_id": p, "p_since_last_watched": 0, "p_limit": 10000}) or []
        library = rpc(hdr, "sync_pull_library", {"p_profile_id": p}) or []
        print(f"\n===== Perfil {p} =====")

        # --- Progreso ---
        tt_prog = {(x["content_id"], x.get("season"), x.get("episode")): x for x in progress
                   if x.get("content_id", "").startswith("tt")}
        push_prog, del_prog = [], []
        for x in progress:
            cid = x.get("content_id", "")
            if not cid.startswith("tmdb:"):
                continue
            tt = to_imdb(x.get("content_type"), cid, x.get("video_id") or "")
            if not tt:
                print(f"  progreso {cid}: sin ID de IMDb, se deja igual")
                continue
            vid = x.get("video_id") or ""
            if not vid.startswith("tt"):
                vid = tt if x.get("season") is None else f"{tt}:{x['season']}:{x['episode']}"
            new = {"content_id": tt, "video_id": vid, **{k: x.get(k) for k in PROG_FIELDS}}
            new = {k: v for k, v in new.items() if v is not None}
            old_tt = tt_prog.get((tt, x.get("season"), x.get("episode")))
            ep = "" if x.get("season") is None else f" T{x['season']}E{x['episode']}"
            if old_tt and (old_tt.get("last_watched") or 0) >= (x.get("last_watched") or 0):
                print(f"  progreso {cid}{ep}: ya hay uno con {tt} más reciente; solo se borra el de TMDB")
            else:
                push_prog.append(new)
                print(f"  progreso {cid}{ep} -> {tt}")
            del_prog.append(x)

        # --- Biblioteca ---
        tt_lib = {x["content_id"] for x in library if x.get("content_id", "").startswith("tt")}
        push_lib, del_lib = [], []
        for x in library:
            cid = x.get("content_id", "")
            if not cid.startswith("tmdb:"):
                continue
            tt = to_imdb(x.get("content_type"), cid)
            if not tt:
                print(f"  biblioteca {cid} «{x.get('name')}»: sin ID de IMDb, se deja igual")
                continue
            if tt in tt_lib:
                print(f"  biblioteca «{x.get('name')}»: ya está con {tt}; solo se borra la de TMDB")
            else:
                new = {"content_id": tt, **{k: x.get(k) for k in LIB_FIELDS}}
                push_lib.append({k: v for k, v in new.items() if v is not None})
                print(f"  biblioteca «{x.get('name')}»: {cid} -> {tt}")
            del_lib.append(x)

        plan[p] = {"progreso_nuevo": push_prog, "progreso_borrar": del_prog,
                   "biblioteca_nueva": push_lib, "biblioteca_borrar": del_lib}
        print(f"  Resumen: progreso {len(push_prog)} nuevos / {len(del_prog)} a borrar · "
              f"biblioteca {len(push_lib)} nuevos / {len(del_lib)} a borrar")

        if DRY_RUN or not (del_prog or del_lib):
            continue
        sys.exit("::error::Borrado aún no implementado: revisar firmas en el log.")

    os.makedirs(OUT_DIR, exist_ok=True)
    with open(os.path.join(OUT_DIR, "plan.json"), "w") as f:
        json.dump({str(k): v for k, v in plan.items()}, f, ensure_ascii=False, indent=1)
    print("\nSimulación terminada: Nuvio no se ha modificado." if DRY_RUN else "\nAplicado.")


if __name__ == "__main__":
    main()
