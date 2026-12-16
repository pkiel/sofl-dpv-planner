"""Build data/parking.json: public parking lots and the ocean shoreline along the SE Florida coast,
from OpenStreetMap (Overpass API). The site reads this file instead of calling Overpass live,
because the free public Overpass servers are often busy.

Run from the repo root:  python3 scripts/build_parking.py
"""
import json, sys, time, urllib.parse, urllib.request

MIRRORS = [
    "https://maps.mail.ru/osm/tools/overpass/api/interpreter",
    "https://overpass.private.coffee/api/interpreter",
    "https://overpass-api.de/api/interpreter",
]
LAT0, LAT1, STEP = 25.40, 27.20, 0.15   # Miami Beach to Jupiter
LON0, LON1 = -80.20, -79.95             # coastal strip only
SKIP_ACCESS = {"private", "no", "customers", "permit"}


def query(q):
    body = urllib.parse.urlencode({"data": q}).encode()
    for attempt in range(10):
        for url in MIRRORS:
            try:
                with urllib.request.urlopen(urllib.request.Request(url, data=body), timeout=180) as r:
                    return json.loads(r.read())
            except Exception as e:  # busy server, timeout or XML error page
                print(f"  {url.split('/')[2]}: {e}", file=sys.stderr)
        time.sleep(10)
    raise SystemExit("All Overpass servers failed")


lots, coast, seen_lot, seen_way = [], [], set(), set()
lat = LAT0
while lat < LAT1 - 1e-6:
    bbox = f"{lat:.2f},{LON0},{min(lat + STEP, LAT1):.2f},{LON1}"
    print("chunk", bbox, file=sys.stderr)
    j = query(f"[out:json][timeout:170][bbox:{bbox}];nwr[amenity=parking];out center tags;way[highway][~'^parking:(left|right|both|lane)'~'.'];out center tags;way[natural=coastline];out geom tags;")
    for e in j["elements"]:
        t = e.get("tags", {})
        if t.get("natural") == "coastline":
            if e["id"] in seen_way or not e.get("geometry"):
                continue
            seen_way.add(e["id"])
            coast.append([[round(g["lat"], 5), round(g["lon"], 5)] for g in e["geometry"]])
        elif t.get("highway"):
            # Street parking mapped on the road itself (parking:both=lane, parking:left=street_side, ...).
            kinds = {v for k, v in t.items() if k in ("parking:both", "parking:left", "parking:right") or k.startswith("parking:lane:")}
            if not kinds & {"lane", "street_side", "on_street", "half_on_kerb", "on_kerb", "parallel", "diagonal", "perpendicular", "yes"}:
                continue
            if any(t[k] in SKIP_ACCESS for k in t if k.startswith("parking:") and k.endswith("access")):
                continue
            c, key = e.get("center"), ("way", e["id"])
            if not c or key in seen_lot:
                continue
            seen_lot.add(key)
            fee = next((t[k] for k in t if k.startswith("parking:") and k.endswith(":fee")), "")
            road = t.get("name") or t.get("ref") or ""
            lots.append([round(c["lat"], 5), round(c["lon"], 5), f"Street parking{' on ' + road if road else ''}", fee, ""])
        elif t.get("amenity") == "parking":
            key = (e["type"], e["id"])
            if key in seen_lot or t.get("access") in SKIP_ACCESS:
                continue
            seen_lot.add(key)
            c = e.get("center") or ({"lat": e["lat"], "lon": e["lon"]} if "lat" in e else None)
            if not c and e.get("geometry"):
                g = e["geometry"]
                c = {"lat": sum(p["lat"] for p in g) / len(g), "lon": sum(p["lon"] for p in g) / len(g)}
            if not c:
                continue
            kind = t.get("parking")
            name = t.get("name") or ("Street parking" if kind in ("street_side", "lane") else "Parking")
            lots.append([round(c["lat"], 5), round(c["lon"], 5), name, t.get("fee") or "", t.get("capacity") or ""])
    lat += STEP
    time.sleep(3)

out = {"source": "OpenStreetMap contributors (ODbL), via Overpass API", "built": time.strftime("%Y-%m-%d"),
       "lots": lots, "coast": coast}
with open("data/parking.json", "w") as f:
    json.dump(out, f, separators=(",", ":"))
print(f"{len(lots)} lots, {len(coast)} coastline ways", file=sys.stderr)
