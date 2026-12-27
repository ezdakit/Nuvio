"""Temporal, solo lectura: ¿el PeLis instalado ofrece búsqueda? No imprime URLs."""
import json, os, sys, urllib.parse, urllib.request, urllib.error
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from reparar_vistos import NUVIO_URL, http, login

def get(url):
    try:
        with urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0"}), timeout=40) as r:
            return r.status, json.loads(r.read())
    except urllib.error.HTTPError as e:
        return e.code, None
    except Exception as e:
        return type(e).__name__, None

rows = http("GET", f"{NUVIO_URL}/rest/v1/addons?select=*", None, login()) or []
mios = [r for r in rows if "//pelis-addon.com/" in (r.get("url") or "")]
print("Instancias de PeLis:", len(mios))
for r in mios:
    url = r["url"].split("?")[0]
    base = url.removesuffix("/manifest.json").rstrip("/")
    for s in (r["url"], base, *base.split("/")[3:]):
        if s:
            print(f"::add-mask::{s}")
    st, m = get(base + "/manifest.json")
    print("activo:", r.get("enabled"), "| manifest:", st)
    if not m:
        continue
    print("versión:", m.get("version"), "| resources:", [x if isinstance(x, str) else x.get("name") for x in m.get("resources", [])])
    busca = []
    for c in m.get("catalogs", []):
        extra = [(e.get("name"), bool(e.get("isRequired"))) for e in c.get("extra", [])]
        print("catálogo:", c.get("type"), c.get("id"), "|", c.get("name"), "| extra:", extra, "| extraSupported:", c.get("extraSupported"))
        if any(n == "search" for n, _ in extra) or "search" in (c.get("extraSupported") or []):
            busca.append(c)
    print("catálogos con búsqueda:", len(busca))
    if busca and r.get("enabled"):
        c = busca[0]
        st, d = get(f"{base}/catalog/{c['type']}/{urllib.parse.quote(c['id'])}/search=matrix.json")
        metas = (d or {}).get("metas") or []
        print("búsqueda «matrix»:", st, len(metas), [x.get("name") for x in metas[:5]])
