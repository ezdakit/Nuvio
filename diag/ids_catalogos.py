"""Diagnóstico temporal, solo lectura: IDs de los catálogos de PeLis importados en AIOMetadata.
El log es público: nunca imprime URL, códigos ni el texto de las excepciones."""
import collections, json, os, re, urllib.parse, urllib.request
API = "https://api.nuvio.tv"
KEY = os.environ["NUVIO_PUBLISHABLE_KEY"]


def req(url, body=None, headers=None):
    h = {"User-Agent": "nuvio-diag/1.0", "Accept": "application/json", **(headers or {})}
    data = None if body is None else json.dumps(body).encode()
    if data:
        h["Content-Type"] = "application/json"
    try:
        with urllib.request.urlopen(urllib.request.Request(url, data, h), timeout=90) as r:
            return json.load(r)
    except Exception as e:
        print("   ERROR", type(e).__name__, getattr(e, "code", ""),
              "retry-after:", (getattr(e, "headers", None) or {}).get("Retry-After"))
        return None


def kind(i):
    return "tt" if re.match(r"tt\d+$", str(i)) else str(i).split(":")[0]


tok = os.environ["TOKEN"]
H = {"apikey": KEY, "Authorization": "Bearer " + tok}
addons = req(API + "/rest/v1/addons?select=url,name,enabled,profile_id,sort_order&profile_id=eq.1&order=sort_order", headers=H) or []
base = {}
for a in addons:
    b = re.sub(r"/manifest\.json.*$", "", a["url"])
    print("::add-mask::" + b)
    for seg in b.split("/")[3:]:
        if len(seg) > 12:
            print("::add-mask::" + seg)
for a in addons:
    b = re.sub(r"/manifest\.json.*$", "", a["url"])
    print("addon:", a["name"], "| activo:", a["enabled"])
    if a["enabled"]:
        if "pelis-addon" in b: base.setdefault("pelis", b)
        if "aiometadata" in b: base.setdefault("aio", b)


def cat(b, c):
    r = req(f"{b}/catalog/{urllib.parse.quote(c['type'], safe='')}/{urllib.parse.quote(c['id'], safe='')}.json")
    return (r or {}).get("metas") or []


mp, ma = (req(base[k] + "/manifest.json") or {} for k in ("pelis", "aio"))
print("AIOMetadata version", ma.get("version"), "| catálogos en total:", len(ma.get("catalogs", [])))
imp = [c for c in ma.get("catalogs", []) if "custom." in c["id"]]
print("importados:", [(c["type"], c.get("name")) for c in imp])
from concurrent.futures import ThreadPoolExecutor
cats = mp.get("catalogs", [])
match = [next((x for x in imp if re.sub(r"[^a-zA-Z0-9]", "_", c["id"]) in x["id"]), None) for c in cats]
with ThreadPoolExecutor(8) as ex:
    origs = list(ex.map(lambda c: cat(base["pelis"], c), cats))
    news = list(ex.map(lambda c: cat(base["aio"], c) if c else [], match))
for c, m, orig, new in zip(cats, match, origs, news):
    print(f"\n== {c['type']} {c['id']} -> {m and m.get('name')}")
    print("   PeLis:", len(orig), dict(collections.Counter(kind(x["id"]) for x in orig)))
    print("   importado:", len(new), dict(collections.Counter((kind(x["id"]), x.get("type")) for x in new)))
    for x in new:
        if kind(x["id"]) != "tt" or re.search("ray gunn|nombre de otro", x.get("name", ""), re.I):
            print("   ", x["id"], "|", x.get("name"))
    print("   primeros PeLis:", [x.get("name") for x in orig[:5]])
    print("   primeros importados:", [x.get("name") for x in new[:5]])
mv = next((n[0] for c, n in zip(cats, news) if c["type"] == "movie" and n), None)
if mv:
    r = req(f"{base['pelis']}/stream/movie/{mv['id']}.json")
    print("\nenlaces de PeLis pidiendo", mv["id"], mv.get("name"), ":", len((r or {}).get("streams") or []))
w = req(API + "/rest/v1/watched_items?select=content_id,title,profile_id&content_id=like.tmdb*", headers=H)
print("\nvistos con ID de TMDB:", w if w is None else [(x["profile_id"], x["content_id"], x["title"]) for x in w])
