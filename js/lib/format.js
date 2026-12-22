/** Number with fixed decimals, or a dash when there is no value. */
export const fmt = (value, decimals = 0) =>
  value == null || value === "" || !isFinite(value) ? "–" : Number(value).toFixed(decimals);

export const yards = (feet, decimals = 0) => fmt(feet / 3, decimals);
export const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;
export const gasName = o2Pct => (+o2Pct === 21 ? "Air" : `EAN${o2Pct}`);
/** 7 -> "007°" */
export const heading = deg => `${String(Math.round(deg) % 360).padStart(3, "0")}°`;

const COMPASS_16 = "N NNE NE ENE E ESE SE SSE S SSW SW WSW W WNW NW NNW".split(" ");
/** Compass point for a bearing, from 16 points (or the 8 main ones). */
export function compass(deg, points = 16) {
  if (deg == null) return "–";
  const index = Math.round((deg * points) / 360);
  return COMPASS_16[(((index % points) + points) % points) * (16 / points)];
}

export const timeOfDay = date => date.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
