#!/usr/bin/env python3
"""Pasa a IDs de IMDb (tt…) los títulos de la biblioteca guardados con tmdb:….

Complementa a reparar_vistos.py, que hace lo mismo con el historial y el
progreso. Por cada título de la biblioteca con tmdb:… que tenga equivalente en
IMDb:
  1. lo añade con el ID tt… y los mismos datos (si no estaba ya con tt…);
  2. relee la biblioteca y, solo si el tt… está, borra el tmdb:….

Lo que no tiene equivalente en IMDb se deja como está.

Variables de entorno: NUVIO_URL, NUVIO_EMAIL, NUVIO_PASSWORD,
NUVIO_PUBLISHABLE_KEY, DRY_RUN ("true"/"false"), PROFILES ("todos" o "1,2").
"""
import json
import os
import sys
import time
import urllib.parse

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from reparar_vistos import NUVIO_URL, http, login, rpc  # noqa: E402

DRY_RUN = os.environ.get("DRY_RUN", "true") != "false"
PROFILES = os.environ.get("PROFILES", "todos").strip()
TMDB = "https://api.themoviedb.org/3"
CLIENT_ID = "github-biblioteca-a-imdb"
LIB_FIELDS = ("content_type", "name", "poster", "poster_shape", "background", "description",
              "release_info", "imdb_rating", "genres", "addon_base_url", "added_at", "logo")


def rpc_args(hdr, name):
    """Parámetros que acepta una función RPC, según el OpenAPI del servidor."""
    spec = http("GET", f"{NUVIO_URL}/rest/v1/", None, hdr) or {}
    post = (spec.get("paths", {}).get(f"/rpc/{name}") or {}).get("post") or {}
    for p in post.get("parameters", []):
        if p.get("in") == "body":
            sch = p.get("schema") or {}
            if "$ref" in sch:
                sch = spec.get("definitions", {}).get(sch["$ref"].split("/")[-1], {})
            return sch.get("properties", {})
    return {}


def main():
    hdr = login()
    firma = rpc_args(hdr, "sync_delete_library_items")
    print(f"Firma de sync_delete_library_items: {json.dumps(firma, ensure_ascii=False)}")

    profiles = sorted({p["profile_index"] for p in rpc(hdr, "sync_pull_profiles", {})})
    if PROFILES not in ("todos", "TODOS", "all"):
        wanted = {int(x) for x in PROFILES.split(",") if x.strip()}
        profiles = [p for p in profiles if p in wanted]
    if not profiles:
        sys.exit("::error::Ninguno de los perfiles indicados existe.")

    creds = rpc(hdr, "sync_pull_provider_credentials", {"p_profile_id": 1}) or []
    tmdb_key = next((c.get("credential_json", {}).get("api_key") for c in creds
                     if c.get("provider") == "tmdb"), "") or ""
    if not tmdb_key:
        sys.exit("::error::El perfil principal no tiene clave de TMDB en Nuvio.")
    print(f"::add-mask::{tmdb_key}")

    def to_imdb(ctype, cid):
        kind = "tv" if ctype == "series" else "movie"
        r = http("GET", f"{TMDB}/{kind}/{cid.split(':', 1)[1]}/external_ids?" +
                 urllib.parse.urlencode({"api_key": tmdb_key}))
        time.sleep(0.05)
        return (r or {}).get("imdb_id") or None

    total = 0
    for p in profiles:
        library = rpc(hdr, "sync_pull_library", {"p_profile_id": p}) or []
        have = {x["content_id"] for x in library}
        push, borrar = [], []
        for x in library:
            cid = x.get("content_id", "")
            if not cid.startswith("tmdb:"):
                continue
            tt = to_imdb(x.get("content_type"), cid)
            if not tt:
                print(f"  Perfil {p}: «{x.get('name')}» ({cid}) sin ID de IMDb, se deja igual")
                continue
            if tt not in have:
                new = {"content_id": tt, **{k: x.get(k) for k in LIB_FIELDS}}
                push.append({k: v for k, v in new.items() if v is not None})
            borrar.append(x)
            print(f"  Perfil {p}: «{x.get('name')}» {cid} -> {tt}" + ("" if tt not in have else " (ya estaba con tt)"))
        total += len(borrar)
        if not borrar or DRY_RUN:
            continue

        if push:
            rpc(hdr, "sync_push_library_items",
                {"p_profile_id": p, "p_origin_client_id": CLIENT_ID, "p_items": push})
        ahora = {x["content_id"] for x in rpc(hdr, "sync_pull_library", {"p_profile_id": p}) or []}
        falta = [i["content_id"] for i in push if i["content_id"] not in ahora]
        if falta:
            print(f"::error::Perfil {p}: tras añadir faltan {falta}. No se borra nada en este perfil.")
            continue

        keys = [x["content_id"] for x in borrar]
        if "p_keys" not in firma:
            sys.exit(f"::error::No sé cómo llamar a sync_delete_library_items: {list(firma)}")
        # p_keys es jsonb sin formato documentado: se prueba con objetos y, si no
        # borra nada, con el content_id a secas. Se comprueba releyendo.
        quedan = keys
        for formato in ([{"content_id": x["content_id"], "content_type": x["content_type"]} for x in borrar], keys):
            try:
                rpc(hdr, "sync_delete_library_items",
                    {"p_profile_id": p, "p_origin_client_id": CLIENT_ID, "p_keys": formato})
            except RuntimeError as e:
                print(f"  (formato no aceptado: {e})")
            despues = {x["content_id"] for x in rpc(hdr, "sync_pull_library", {"p_profile_id": p}) or []}
            quedan = [k for k in keys if k in despues]
            if not quedan:
                break
        if quedan:
            print(f"::error::Perfil {p}: no se pudieron borrar {quedan}")
        else:
            print(f"  Perfil {p}: OK, ya no queda ninguno con tmdb:…")

    print(f"\nTotal: {total} títulos " + ("por pasar a tt… (simulación, Nuvio no se ha modificado)."
                                       if DRY_RUN else "procesados."))


if __name__ == "__main__":
    main()
