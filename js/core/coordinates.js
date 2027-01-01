// Map coordinates as text: how they are shown, and the formats the search box understands.

/** "25.70580, -80.07977" (about 3 ft precision). */
export const formatPoint = p => p.map(v => v.toFixed(5)).join(", ");

// Florida, the Keys and the nearest Bahamas. Anything else is a typo or a half-typed number.
const AREA = { lat: [23, 32], lon: [-88, -77] };
const within = (value, [min, max]) => value >= min && value <= max;

/** Degrees from [deg], [deg, min] or [deg, min, sec] strings, or NaN. */
function toDegrees([deg, min = 0, sec = 0]) {
  if (min >= 60 || sec >= 60) return NaN;
  const size = Math.abs(deg) + min / 60 + sec / 3600;
  return deg < 0 ? -size : size;
}

/**
 * [lat, lon] from typed or pasted text, or null. Latitude comes first unless N/S/E/W letters say otherwise.
 * Takes 25.7058 -80.07977, 25.7058, -80.07977, N25 42.348 W80 04.786 and 25°42'20.9"N 80°04'47.2"W.
 * A longitude without a minus sign or a W is taken as west.
 */
export function parseCoordinates(input) {
  const text = input
    .toUpperCase()
    .replace(/[\u2212\u2013]/g, "-")
    .replace(/(\d[°\s]*)-(?=\d+\.?\d*['′’\s]*[NSEW])/g, "$1 "); // 25-42.348N
  if (!/^[-+\d.,;:°º'′’"″”NSEW()\s]+$/.test(text)) return null;

  const numbers = text.match(/[-+]?(?:\d+\.?\d*|\.\d+)/g) || [];
  const letters = (text.match(/[NSEW]/g) || []).join("");
  if (![2, 4, 6].includes(numbers.length) || !/^([NS][EW]|[EW][NS])?$/.test(letters)) return null;

  const half = numbers.length / 2;
  const parts = [numbers.slice(0, half), numbers.slice(half)];
  // Only the degrees can carry a sign.
  if (parts.some(([, ...rest]) => rest.some(n => /^[-+]/.test(n)))) return null;
  if (/^[EW]/.test(letters)) parts.reverse();

  const lat = toDegrees(parts[0]) * (letters.includes("S") ? -1 : 1);
  const lonSize = Math.abs(toDegrees(parts[1]));
  const lon = letters.includes("E") ? lonSize : -lonSize;
  return within(lat, AREA.lat) && within(lon, AREA.lon) ? [lat, lon] : null;
}
