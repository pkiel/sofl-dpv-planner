"""Builds data/parking.json: public parking and the ocean shoreline along the SE Florida coast, from
OpenStreetMap (Overpass API). The site reads this file instead of calling Overpass live, because the
free public Overpass servers are often busy.

Run:  python3 tools/dpv/scripts/build_parking.py
"""
import json
import sys
import time
import urllib.parse
import urllib.request

from common import write_json

MIRRORS = [
    "https://maps.mail.ru/osm/tools/overpass/api/interpreter",
    "https://overpass.private.coffee/api/interpreter",
    "https://overpass-api.de/api/interpreter",
]
ATTEMPTS = 10
SOUTH, NORTH, STEP = 25.40, 27.20, 0.15  # Miami Beach to Jupiter
WEST, EAST = -80.20, -79.95  # coastal strip only
QUERY = """[out:json][timeout:170][bbox:{bbox}];
nwr[amenity=parking];out center tags;
way[highway][~'^parking:(left|right|both|lane)'~'.'];out center tags;
way[natural=coastline];out geom tags;"""

CLOSED_ACCESS = {"private", "no", "customers", "permit"}
CURB_PARKING = {
    "lane", "street_side", "on_street", "half_on_kerb", "on_kerb", "parallel", "diagonal", "perpendicular", "yes",
}  # fmt: skip


def overpass(query):
    body = urllib.parse.urlencode({"data": query}).encode()
    for _ in range(ATTEMPTS):
        for url in MIRRORS:
            try:
                with urllib.request.urlopen(url, data=body, timeout=180) as response:
                    return json.load(response)["elements"]
            except Exception as error:  # busy server, timeout or an XML error page
                print(f"  {url.split('/')[2]}: {error}", file=sys.stderr)
        time.sleep(10)
    raise SystemExit("All Overpass servers failed")


def bboxes():
    """The coast in chunks small enough for the public servers."""
    for i in range(round((NORTH - SOUTH) / STEP)):
        south = SOUTH + i * STEP
        yield f"{south:.2f},{WEST},{min(south + STEP, NORTH):.2f},{EAST}"


def parking_lot(tags):
    """(name, fee, capacity) of a mapped lot, or None when the public can't use it."""
    if tags.get("access") in CLOSED_ACCESS:
        return None
    on_street = tags.get("parking") in ("street_side", "lane")
    name = tags.get("name") or ("Street parking" if on_street else "Parking")
    return name, tags.get("fee") or "", tags.get("capacity") or ""


def street_parking(tags):
    """The same for parking mapped on the road itself (parking:both=lane, parking:left=street_side...)."""
    parking = {key: value for key, value in tags.items() if key.startswith("parking:")}
    kinds = {
        value
        for key, value in parking.items()
        if key in ("parking:both", "parking:left", "parking:right") or key.startswith("parking:lane:")
    }
    closed = any(value in CLOSED_ACCESS for key, value in parking.items() if key.endswith("access"))
    if closed or not kinds & CURB_PARKING:
        return None
    fee = next((value for key, value in parking.items() if key.endswith(":fee")), "")
    road = tags.get("name") or tags.get("ref")
    return f"Street parking on {road}" if road else "Street parking", fee, ""


def main():
    lots, coast = {}, {}  # by OpenStreetMap id, since neighboring chunks repeat what crosses their edge
    for bbox in bboxes():
        print("chunk", bbox)
        for element in overpass(QUERY.format(bbox=bbox)):
            key, tags = (element["type"], element["id"]), element.get("tags", {})
            if tags.get("natural") == "coastline":
                if key not in coast and element.get("geometry"):
                    coast[key] = [[round(p["lat"], 5), round(p["lon"], 5)] for p in element["geometry"]]
                continue
            center = element.get("center") or (element if "lat" in element else None)
            details = (street_parking if tags.get("highway") else parking_lot)(tags)
            if key not in lots and center and details:
                lots[key] = [round(center["lat"], 5), round(center["lon"], 5), *details]
        time.sleep(3)

    data = {
        "source": "OpenStreetMap contributors (ODbL), via Overpass API",
        "built": time.strftime("%Y-%m-%d"),
        "lots": list(lots.values()),
        "coast": list(coast.values()),
    }
    write_json("parking.json", data, separators=(",", ":"))
    print(f"{len(lots)} lots, {len(coast)} coastline ways")


if __name__ == "__main__":
    main()
