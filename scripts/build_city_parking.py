"""Build data/parking_city.json: official parking from city GIS services (on-street zones and
public lots), to fill gaps in OpenStreetMap. Each entry: [lat, lon, name, fee, capacity, source].

Run from the repo root:  python3 scripts/build_city_parking.py
"""
import json, sys, urllib.parse, urllib.request

# (source label, layer URL, function(attributes) -> (name, fee, capacity) or None to skip)
def ftl_street(a):
    note = " ".join((a.get("COMMENTS") or "").split())
    return ("Metered street parking" + (f" · {note}" if note else ""), "yes", a.get("SPACES") or "")

def ftl_lot(a):
    # PERMIT marks lots that also sell permits; they still have hourly public parking.
    rate = " ".join((a.get("RATE01") or "").split())
    return ((a.get("LOTGARAGE") or "City lot").strip() + (f" · {rate}" if rate else ""), "yes", "")

def delray(a):
    fee = next((ln.strip() for ln in (a.get("Parking_Fe") or "").splitlines() if ln.strip()), "")
    return ((a.get("Name_Desc") or "City lot").strip() + (f" · {fee}" if fee else ""), "yes" if fee else "", a.get("Total_Spac") or "")

def miami_beach(a):
    nm = (a.get("Garage_Lot") or "City lot").strip()
    rate = a.get("Hourly_Rat")
    return (nm + (f" · {rate}" if rate else ""), "yes", a.get("Total_Spac") or "")

DELRAY = "https://services2.arcgis.com/92kMucGmNKfdbsRT/arcgis/rest/services"
_delray_fees = None
def delray_street(a):
    # Fees and hours are kept per district in a companion layer (Beach, Downtown, Atlantic Ave...).
    global _delray_fees
    if _delray_fees is None:
        q = urllib.parse.urlencode({"where": "1=1", "outFields": "Parking_Zo,Parking_Fe,Days_and_T", "returnGeometry": "false", "f": "json"})
        rows = json.load(urllib.request.urlopen(f"{DELRAY}/ON_STREET_PARKING_DU/FeatureServer/0/query?{q}", timeout=60))["features"]
        _delray_fees = {r["attributes"]["Parking_Zo"].strip().upper(): r["attributes"] for r in rows}
    z = _delray_fees.get((a.get("DISTRICT") or "").strip().upper()) or {}
    fee = " ".join(f"{z.get('Parking_Fe') or ''} {('(' + ' '.join(z['Days_and_T'].split()) + ')') if z.get('Days_and_T') else ''}".split())
    street = (a.get("STREET") or "").title().replace("Sr A1A", "A1A").replace("Sr A1a", "A1A")
    return (f"Metered street parking · {street}" + (f" · {fee}" if fee else ""), "yes", a.get("SPACES") or "")

SOURCES = [
    ("City of Fort Lauderdale", "https://gis.fortlauderdale.gov/server/rest/services/ParkingOnStreet/MapServer/0", ftl_street),
    ("City of Fort Lauderdale", "https://gis.fortlauderdale.gov/server/rest/services/ParkingLot/MapServer/0", ftl_lot),
    ("City of Delray Beach", "https://services2.arcgis.com/92kMucGmNKfdbsRT/arcgis/rest/services/DRB_PARKING_AREAS_LOTS/FeatureServer/0", delray),
    ("City of Delray Beach", "https://services2.arcgis.com/92kMucGmNKfdbsRT/arcgis/rest/services/DRB_PARKING_AREAS_GARAGES/FeatureServer/0", delray),
    ("City of Delray Beach", f"{DELRAY}/ON_STREET_PARKING_D/FeatureServer/0", delray_street),
    ("City of Miami Beach", "https://services3.arcgis.com/5KQFejGl1FEovEL6/arcgis/rest/services/Garage_and_Lot_Locations/FeatureServer/0", miami_beach),
]


def centroid(g):
    if "x" in g:
        return g["y"], g["x"]
    pts = [p for ring in g.get("rings") or g.get("paths") or [] for p in ring]
    if not pts:
        return None
    return sum(p[1] for p in pts) / len(pts), sum(p[0] for p in pts) / len(pts)


import math

def sample_line(g, step_m=80):
    """Points every ~80 m along a polyline, so a long metered street is found near any of its blocks."""
    out = []
    for path in g.get("paths") or []:
        out.append((path[0][1], path[0][0]))
        for (x0, y0), (x1, y1) in zip(path, path[1:]):
            d = math.hypot((x1 - x0) * 111000 * math.cos(math.radians(y0)), (y1 - y0) * 111000)
            n = int(d // step_m)
            for k in range(1, n + 1):
                t = k * step_m / d
                out.append((y0 + t * (y1 - y0), x0 + t * (x1 - x0)))
            out.append((y1, x1))
    return out


out = []
group = 0
for label, url, fn in SOURCES:
    offset, n = 0, 0
    while True:
        q = urllib.parse.urlencode({"where": "1=1", "outFields": "*", "outSR": "4326", "returnGeometry": "true",
                                    "resultOffset": offset, "resultRecordCount": 1000, "f": "json"})
        j = json.load(urllib.request.urlopen(f"{url}/query?{q}", timeout=60))
        feats = j.get("features", [])
        for f in feats:
            g = f.get("geometry") or {}
            r = fn(f["attributes"])
            if not r:
                continue
            if g.get("paths"):
                # One entry per sample point; a shared group id lets the site list the street once.
                group += 1
                for c in sample_line(g):
                    out.append([round(c[0], 5), round(c[1], 5), r[0][:120], r[1], str(r[2]), label, group])
                n += 1
                continue
            c = centroid(g)
            if c:
                out.append([round(c[0], 5), round(c[1], 5), r[0][:120], r[1], str(r[2]), label])
                n += 1
        if not j.get("exceededTransferLimit") or not feats:
            break
        offset += len(feats)
    print(f"{label}: {n} from {url.split('/services/')[1]}", file=sys.stderr)

with open("data/parking_city.json", "w") as fh:
    json.dump({"lots": out}, fh, separators=(",", ":"))
print(f"{len(out)} total", file=sys.stderr)
