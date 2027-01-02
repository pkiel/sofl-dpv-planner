"""Shared by the build_*.py scripts: ArcGIS queries and writing data files."""
import json
import urllib.parse
import urllib.request
from pathlib import Path

DATA = Path(__file__).resolve().parent.parent / "data"


def get_json(url, **params):
    """One ArcGIS REST call. ArcGIS reports errors in the body with status 200, so check for them."""
    query = urllib.parse.urlencode({**params, "f": "json"})
    with urllib.request.urlopen(f"{url}?{query}", timeout=60) as response:
        result = json.load(response)
    if "error" in result:
        raise RuntimeError(f"{url}: {result['error']}")
    return result


def features(layer_url, **params):
    """Yields every feature of a layer, page by page."""
    offset = 0
    while True:
        page = get_json(f"{layer_url}/query", **params, resultOffset=offset)
        found = page.get("features", [])
        yield from found
        offset += len(found)
        if not found or not page.get("exceededTransferLimit"):
            return


def squeeze(text):
    """Collapses runs of whitespace; None becomes an empty string."""
    return " ".join((text or "").split())


def to_float(value):
    try:
        return float(value)
    except (TypeError, ValueError):
        return None


def write_json(name, data, **options):
    with open(DATA / name, "w") as file:
        json.dump(data, file, **options)
