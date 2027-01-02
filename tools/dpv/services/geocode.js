import { getJSON } from "../../../shared/lib/http.js";

const names = new Map();

/** Name of the place at a point ("South Ocean Boulevard, Delray Beach") from OpenStreetMap, or null. */
export function placeName(lat, lon) {
  const key = `${lat.toFixed(4)},${lon.toFixed(4)}`;
  if (!names.has(key))
    names.set(
      key,
      lookUpName(lat, lon).catch(() => null)
    );
  return names.get(key);
}

async function lookUpName(lat, lon) {
  const query = new URLSearchParams({ format: "jsonv2", zoom: 17, addressdetails: 1, lat, lon });
  const { name, address: a = {} } = await getJSON(`https://nominatim.openstreetmap.org/reverse?${query}`);
  const town = a.town || a.city || a.village || a.hamlet || a.municipality || a.suburb;
  const spot = name && name !== town ? name : a.road;
  return [spot, town].filter(Boolean).join(", ") || null;
}
