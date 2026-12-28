"""Diagnóstico temporal, solo lectura: IDs de los catálogos de PeLis importados en AIOMetadata.
El log es público: nunca imprime URL, códigos ni el texto de las excepciones."""
import collections, json, os, re, urllib.parse, urllib.request
API = "https://api.nuvio.tv"
KEY = os.environ["NUVIO_PUBLISHABLE_KEY"]


def req(url, body=None, headers=None):
    h = {"User-Agent": "Mozilla/5.0", "Accept": "application/json", **(headers or {})}
    data = None if body is None else json.dumps(body).encode()
    if data:
        h["Content-Type"] = "application/json"
    try:
        with urllib.request.urlopen(urllib.request.Request(url, data, h), timeout=90) as r:
            return json.load(r)
    except Exception as e:
        print("   ERROR", type(e).__name__, getattr(e, "code", ""))
        return None


def kind(i):
    return "tt" if re.match(r"tt\d+$", str(i)) else str(i).split(":")[0]


tok = req(API + "/auth/v1/token?grant_type=password",
          {"email": os.environ["NUVIO_EMAIL"], "password": os.environ["NUVIO_PASSWORD"]}, {"apikey": KEY})
if not tok:
    raise SystemExit("login fallido")
tok = tok["access_token"]
print("::add-mask::" + tok)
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
    r = req(f"{b}/catalog/{c['type']}/{urllib.parse.quote(c['id'], safe='')}.json")
    return (r or {}).get("metas") or []


mp, ma = (req(base[k] + "/manifest.json") or {} for k in ("pelis", "aio"))
print("AIOMetadata version", ma.get("version"), "| catálogos en total:", len(ma.get("catalogs", [])))
imp = [c for c in ma.get("catalogs", []) if "custom." in c["id"]]
print("importados:", [(c["type"], c.get("name")) for c in imp])
first = None
for c in mp.get("catalogs", []):
    orig = cat(base["pelis"], c)
    tail = re.sub(r"[^a-zA-Z0-9]", "_", c["id"])
    m = [x for x in imp if x["id"].endswith(tail) and x["type"] == c["type"]]
    print(f"\n== {c['type']} {c['id']}: PeLis {len(orig)}", dict(collections.Counter(kind(x['id']) for x in orig)))
    if not m:
        print("   sin catálogo importado equivalente"); continue
    new = cat(base["aio"], m[0])
    print(f"   importado {len(new)}", dict(collections.Counter(kind(x['id']) for x in new)))
    for x in new:
        if kind(x["id"]) != "tt":
            print("   no IMDb:", x["id"], "|", x.get("name"))
    if new and not first and c["type"] == "movie":
        first = (orig[0]["id"] if orig else None, new[0]["id"], new[0].get("name"))
if first:
    print("\nenlaces de PeLis para", first[2])
    r = req(f"{base['pelis']}/stream/movie/{first[1]}.json")
    print("  ", kind(first[1]), len((r or {}).get("streams") or []))
w = req(API + "/rest/v1/watched_items?select=content_id,title,profile_id&content_id=like.tmdb*", headers=H)
print("\nvistos con ID de TMDB:", w if w is None else [(x["profile_id"], x["content_id"], x["title"]) for x in w])
