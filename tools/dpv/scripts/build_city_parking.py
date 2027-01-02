"""Builds data/parking_city.json: official parking from city GIS services (on-street zones and public
lots), to fill gaps in OpenStreetMap.

Each entry is [lat, lon, name, fee, capacity, source], plus a group number for on-street zones, which
are sampled along the street so they're found near any block and listed once.

Run:  python3 tools/dpv/scripts/build_city_parking.py
"""
import math
from functools import cache
from itertools import count

from common import features, squeeze, write_json

FTL = "https://gis.fortlauderdale.gov/server/rest/services"
DELRAY = "https://services2.arcgis.com/92kMucGmNKfdbsRT/arcgis/rest/services"
MIAMI_BEACH = "https://services3.arcgis.com/5KQFejGl1FEovEL6/arcgis/rest/services"
MAX_NAME = 120
SAMPLE_EVERY_M = 80
M_PER_DEGREE = 111000


# ---------- One function per layer: attributes -> (name, fee, capacity) ----------
def label(*parts):
    return " · ".join(part for part in parts if part)


def ftl_street(a):
    return label("Metered street parking", squeeze(a.get("COMMENTS"))), "yes", a.get("SPACES")


def ftl_lot(a):
    # PERMIT marks lots that also sell permits; they still have hourly public parking.
    return label((a.get("LOTGARAGE") or "City lot").strip(), squeeze(a.get("RATE01"))), "yes", ""


def delray_lot(a):
    lines = (line.strip() for line in (a.get("Parking_Fe") or "").splitlines())
    fee = next(filter(None, lines), "")
    return label((a.get("Name_Desc") or "City lot").strip(), fee), "yes" if fee else "", a.get("Total_Spac")


@cache
def delray_districts():
    """Fees and hours are kept per district (Beach, Downtown, Atlantic Ave...) in a companion layer."""
    rows = features(
        f"{DELRAY}/ON_STREET_PARKING_DU/FeatureServer/0",
        where="1=1",
        outFields="Parking_Zo,Parking_Fe,Days_and_T",
        returnGeometry="false",
    )
    return {row["attributes"]["Parking_Zo"].strip().upper(): row["attributes"] for row in rows}


def delray_street(a):
    district = delray_districts().get((a.get("DISTRICT") or "").strip().upper(), {})
    hours = squeeze(district.get("Days_and_T"))
    fee = squeeze(f"{district.get('Parking_Fe') or ''} {f'({hours})' if hours else ''}")
    street = (a.get("STREET") or "").title().replace("Sr A1A", "A1A").replace("Sr A1a", "A1A")
    return label(f"Metered street parking · {street}", fee), "yes", a.get("SPACES")


def miami_beach_lot(a):
    return label((a.get("Garage_Lot") or "City lot").strip(), a.get("Hourly_Rat")), "yes", a.get("Total_Spac")


SOURCES = [
    ("City of Fort Lauderdale", f"{FTL}/ParkingOnStreet/MapServer/0", ftl_street),
    ("City of Fort Lauderdale", f"{FTL}/ParkingLot/MapServer/0", ftl_lot),
    ("City of Delray Beach", f"{DELRAY}/DRB_PARKING_AREAS_LOTS/FeatureServer/0", delray_lot),
    ("City of Delray Beach", f"{DELRAY}/DRB_PARKING_AREAS_GARAGES/FeatureServer/0", delray_lot),
    ("City of Delray Beach", f"{DELRAY}/ON_STREET_PARKING_D/FeatureServer/0", delray_street),
    ("City of Miami Beach", f"{MIAMI_BEACH}/Garage_and_Lot_Locations/FeatureServer/0", miami_beach_lot),
]


# ---------- Geometry ----------
def centroid(geometry):
    if "x" in geometry:
        return geometry["y"], geometry["x"]
    points = [point for ring in geometry.get("rings", []) for point in ring]
    if not points:
        return None
    return sum(p[1] for p in points) / len(points), sum(p[0] for p in points) / len(points)


def sample_line(geometry):
    """Points every 80 m or so along a polyline, plus its corners."""
    for path in geometry["paths"]:
        yield path[0][1], path[0][0]
        for (x0, y0), (x1, y1) in zip(path, path[1:]):
            dx, dy = (x1 - x0) * M_PER_DEGREE * math.cos(math.radians(y0)), (y1 - y0) * M_PER_DEGREE
            length = math.hypot(dx, dy)
            for step in range(1, int(length // SAMPLE_EVERY_M) + 1):
                t = step * SAMPLE_EVERY_M / length
                yield y0 + t * (y1 - y0), x0 + t * (x1 - x0)
            yield y1, x1


def main():
    lots = []
    groups = count(1)
    for source, url, describe in SOURCES:
        before = len(lots)
        for feature in features(url, where="1=1", outFields="*", outSR=4326, returnGeometry="true", resultRecordCount=1000):
            name, fee, capacity = describe(feature["attributes"])
            details = [name[:MAX_NAME], fee, str(capacity or ""), source]
            geometry = feature.get("geometry") or {}
            if geometry.get("paths"):
                details.append(next(groups))
                points = sample_line(geometry)
            else:
                center = centroid(geometry)
                points = [center] if center else []
            lots += [[round(lat, 5), round(lon, 5), *details] for lat, lon in points]
        print(f"{source}: {len(lots) - before} points from {url.split('/services/')[1]}")

    write_json("parking_city.json", {"lots": lots}, separators=(",", ":"))
    print(f"{len(lots)} total")


if __name__ == "__main__":
    main()
