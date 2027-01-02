"""Builds data/wrecks.json: every charted or recorded wreck off Southeast Florida that is not already in
FWC's artificial reef list (which the site loads live).

Sources
  - data/wrecks_extra.json: hand-entered wrecks (name, lat, lon, depthFt, notes). Edit freely.
  - NOAA AWOIS (Automated Wreck and Obstruction Information System), named historic wrecks.
    NOAA retired AWOIS and its live service is offline, so this reads a public ArcGIS copy.
  - NOAA Electronic Navigational Charts (ENC Direct), wreck points at every chart scale.
    Official and current, but most charted wrecks have no name.

Run:  python3 tools/dpv/scripts/build_wrecks.py
"""
import json
import math
from datetime import date

from common import DATA, features, get_json, squeeze, to_float, write_json

ENC = "https://gis.charttools.noaa.gov/arcgis/rest/services/encdirect"
ENC_SCALES = ["enc_general", "enc_coastal", "enc_approach", "enc_harbour", "enc_berthing"]
AWOIS = (
    "https://services1.arcgis.com/B4MnusZHL3vmqU3t/arcgis/rest/services"
    "/Vulnerability_shipwrecks_v2_WFL1/FeatureServer/0"
)
FWC = (
    "https://gis.myfwc.com/mapping/rest/services/Open_Data"
    "/Artificial_Reef_Locations_in_Florida/MapServer/12"
)
IN_AREA = {
    "geometry": "-80.35,25.3,-79.85,27.35",  # Miami-Dade through Martin County
    "geometryType": "esriGeometryEnvelope",
    "inSR": 4326,
    "outSR": 4326,
}
CATEGORIES = {
    1: "Non-dangerous wreck",
    2: "Dangerous wreck",
    3: "Distributed remains of wreck",
    4: "Wreck showing mast",
    5: "Wreck showing hull",
}
UNNAMED = "Wreck"
ALREADY_A_REEF = {"Mystic Isle"}  # AWOIS has it at an approximate position; the reef list has the real one
SAME_AS_REEF_M = 60
SAME_WRECK_M = 150
FT_PER_M = 3.28084


def distance_m(a, b):
    lon_scale = math.cos(math.radians(a[0]))
    return math.hypot((a[0] - b[0]) * 111320, (a[1] - b[1]) * 111320 * lon_scale)


# ---------- Sources ----------
def hand_entered():
    path = DATA / "wrecks_extra.json"
    rows = json.loads(path.read_text()) if path.exists() else []
    return [{"source": "Hand-entered", **row} for row in reversed(rows)]


def awois_wrecks():
    fields = "VESSLTERMS,YEARSUNK,HISTORY,LATDEC,LONDEC"
    for feature in features(AWOIS, outFields=fields, returnGeometry="false", **IN_AREA):
        a = feature["attributes"]
        lat, lon = to_float(a["LATDEC"]), to_float(a["LONDEC"])
        if lat is None or lon is None:
            continue
        name = (a["VESSLTERMS"] or "").strip().title()
        if name in ALREADY_A_REEF:
            continue
        yield {
            "name": UNNAMED if name in ("", "Unknown") else name,
            "lat": round(lat, 6),
            "lon": round(lon, 6),
            "depthFt": None,  # AWOIS depth units vary by record; the site looks up the depth instead
            "yearSunk": str(a["YEARSUNK"] or "").strip() or None,
            "notes": squeeze(a["HISTORY"])[:400],
            "source": "NOAA AWOIS",
        }


def charted_wrecks():
    fields = "OBJNAM,CATWRK,VALSOU,INFORM"
    for scale in ENC_SCALES:
        service = f"{ENC}/{scale}/MapServer"
        for layer in get_json(f"{service}/layers")["layers"]:
            if not layer["name"].endswith("Wreck_point"):
                continue
            for feature in features(f"{service}/{layer['id']}", outFields=fields, returnGeometry="true", **IN_AREA):
                a, point = feature["attributes"], feature["geometry"]
                depth_m = to_float(a.get("VALSOU"))
                yield {
                    "name": (a.get("OBJNAM") or "").strip() or UNNAMED,
                    "lat": round(point["y"], 6),
                    "lon": round(point["x"], 6),
                    "depthFt": round(depth_m * FT_PER_M) if depth_m and depth_m > 0 else None,
                    "category": CATEGORIES.get(to_float(a.get("CATWRK"))),
                    "notes": squeeze(a.get("INFORM"))[:300],
                    "source": "NOAA nautical chart",
                }


def artificial_reefs():
    """Where the site shows each reef: FWC's position, or Miami-Dade County's where that corrects it."""
    county = json.loads((DATA / "miami_dade_reefs.json").read_text())
    corrected = {c["deployId"]: (c["lat"], c["lon"]) for c in county["corrections"]}
    rows = features(FWC, where="Coast='Atlantic'", outFields="DeployID,Lat_DD,Long_DD", returnGeometry="false")
    state = [r["attributes"] for r in rows]
    return [
        *(corrected.get(a["DeployID"], (a["Lat_DD"], a["Long_DD"])) for a in state if a["Lat_DD"]),
        *((r["lat"], r["lon"]) for r in county["reefs"]),
    ]


# ---------- Merging ----------
def merge(wrecks, reefs):
    """Drops wrecks sitting on a reef the site already shows, and folds repeats into the first record."""
    kept = []
    for wreck in wrecks:
        here = (wreck["lat"], wreck["lon"])
        if any(distance_m(here, reef) < SAME_AS_REEF_M for reef in reefs):
            continue
        same = next((k for k in kept if distance_m(here, (k["lat"], k["lon"])) < SAME_WRECK_M), None)
        if not same:
            kept.append(wreck)
            continue
        if same["name"] == UNNAMED:
            same["name"] = wreck["name"]
        same["depthFt"] = same.get("depthFt") or wreck.get("depthFt")
    return kept


def main():
    # Best names first, so they win where positions overlap.
    wrecks = merge([*hand_entered(), *awois_wrecks(), *charted_wrecks()], artificial_reefs())
    write_json("wrecks.json", {"generated": date.today().isoformat(), "wrecks": wrecks}, indent=0)
    named = sum(wreck["name"] != UNNAMED for wreck in wrecks)
    print(f"{len(wrecks)} wrecks written ({named} named)")


if __name__ == "__main__":
    main()
