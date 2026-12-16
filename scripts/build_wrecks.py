"""Builds data/wrecks.json: every charted or recorded wreck off Southeast Florida that is not
already in FWC's artificial reef list (which the site loads live).

Sources
  - NOAA Electronic Navigational Charts (ENC Direct), wreck points at every chart scale.
    Official and current, but most charted wrecks have no name.
  - NOAA AWOIS (Automated Wreck and Obstruction Information System), named historic wrecks.
    NOAA retired AWOIS and its live service is offline, so this reads a public ArcGIS copy.
  - data/wrecks_extra.json: hand-entered wrecks (name, lat, lon, depth_ft, notes). Edit freely.

Run:  python3 scripts/build_wrecks.py
"""
import json, math, os, urllib.parse, urllib.request

BBOX = (-80.35, 25.3, -79.85, 27.35)  # lon/lat: Miami-Dade through Martin County
ENC = "https://gis.charttools.noaa.gov/arcgis/rest/services/encdirect/{svc}/MapServer"
ENC_SERVICES = ["enc_general", "enc_coastal", "enc_approach", "enc_harbour", "enc_berthing"]
AWOIS = "https://services1.arcgis.com/B4MnusZHL3vmqU3t/arcgis/rest/services/Vulnerability_shipwrecks_v2_WFL1/FeatureServer/0"
FWC = "https://gis.myfwc.com/mapping/rest/services/Open_Data/Artificial_Reef_Locations_in_Florida/MapServer/12"
CATWRK = {1: "Non-dangerous wreck", 2: "Dangerous wreck", 3: "Distributed remains of wreck", 4: "Wreck showing mast", 5: "Wreck showing hull"}
HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, "..", "data", "wrecks.json")
EXTRA = os.path.join(HERE, "..", "data", "wrecks_extra.json")


def get(url, **params):
    q = urllib.parse.urlencode({**params, "f": "json"})
    with urllib.request.urlopen(f"{url}?{q}", timeout=60) as r:
        j = json.load(r)
    if "error" in j:
        raise RuntimeError(f"{url}: {j['error']}")
    return j


def dist_m(a, b):
    k = math.cos(math.radians(a[0]))
    return math.hypot((a[0] - b[0]) * 111320, (a[1] - b[1]) * 111320 * k)


def env():
    return dict(geometry=",".join(map(str, BBOX)), geometryType="esriGeometryEnvelope", inSR=4326, outSR=4326)


def main():
    wrecks = []

    # Named AWOIS wrecks first, so they win when positions overlap.
    for f in get(AWOIS + "/query", outFields="VESSLTERMS,DEPTH,SOUNDING_T,YEARSUNK,HISTORY,LATDEC,LONDEC,GP_QUALITY", returnGeometry="false", **env())["features"]:
        a = f["attributes"]
        name = (a["VESSLTERMS"] or "").strip().title()
        try:
            lat, lon = float(a["LATDEC"]), float(a["LONDEC"])
        except (TypeError, ValueError):
            continue
        try:
            depth = float(a["DEPTH"])
        except (TypeError, ValueError):
            depth = None
        wrecks.append({
            "name": name if name and name.upper() not in ("UNKNOWN", "WRECK") else "Unidentified wreck",
            "lat": round(lat, 6), "lon": round(lon, 6),
            "depthFt": None,  # AWOIS depth units vary by record; the site looks depth up from NOAA bathymetry instead
            "yearSunk": (str(a["YEARSUNK"] or "").strip() or None),
            "notes": " ".join((a["HISTORY"] or "").split())[:400],
            "source": "NOAA AWOIS"
        })

    for row in json.load(open(EXTRA)) if os.path.exists(EXTRA) else []:
        wrecks.insert(0, {**row, "source": row.get("source", "Hand-entered")})

    # Charted wrecks from every ENC scale band.
    for svc in ENC_SERVICES:
        base = ENC.format(svc=svc)
        layers = [l["id"] for l in get(base + "/layers")["layers"] if l["name"].endswith("Wreck_point")]
        for lid in layers:
            for f in get(f"{base}/{lid}/query", outFields="OBJNAM,CATWRK,VALSOU,WATLEV,INFORM,SORDAT", returnGeometry="true", **env())["features"]:
                a, g = f["attributes"], f["geometry"]
                cat = CATWRK.get(int(a["CATWRK"])) if str(a.get("CATWRK") or "").strip().isdigit() else None
                try:
                    val = float(a.get("VALSOU"))
                except (TypeError, ValueError):
                    val = None
                wrecks.append({
                    "name": (a.get("OBJNAM") or "").strip() or "Charted wreck",
                    "lat": round(g["y"], 6), "lon": round(g["x"], 6),
                    "depthFt": round(val * 3.28084) if val and val > 0 else None,
                    "category": cat, "notes": " ".join((a.get("INFORM") or "").split())[:300],
                    "source": "NOAA nautical chart"
                })

    # FWC artificial reefs are loaded live by the site; skip anything sitting on one.
    fwc = [(f["attributes"]["Lat_DD"], f["attributes"]["Long_DD"]) for f in get(
        FWC + "/query", where="Coast='Atlantic'", outFields="Lat_DD,Long_DD", returnGeometry="false", resultRecordCount=5000)["features"]
        if f["attributes"]["Lat_DD"]]

    kept = []
    for w in wrecks:
        p = (w["lat"], w["lon"])
        if any(dist_m(p, q) < 60 for q in fwc):
            continue
        dup = next((k for k in kept if dist_m(p, (k["lat"], k["lon"])) < 80), None)
        if dup:
            if dup["name"] in ("Charted wreck", "Unidentified wreck") and w["name"] not in ("Charted wreck", "Unidentified wreck"):
                dup["name"] = w["name"]
            dup["depthFt"] = dup["depthFt"] or w["depthFt"]
            continue
        kept.append(w)

    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    json.dump({"generated": __import__("datetime").date.today().isoformat(), "wrecks": kept}, open(OUT, "w"), indent=0)
    named = sum(1 for k in kept if k["name"] not in ("Charted wreck", "Unidentified wreck"))
    print(f"{len(kept)} wrecks written ({named} named) to {OUT}")


if __name__ == "__main__":
    main()
