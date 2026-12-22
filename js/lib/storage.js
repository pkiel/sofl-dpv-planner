// JSON in localStorage. Reads and cache writes never throw: private windows and full disks are normal.
const WEEK_MS = 7 * 864e5;

export function readLocal(key, fallback = null) {
  try {
    return JSON.parse(localStorage.getItem(key)) ?? fallback;
  } catch {
    return fallback;
  }
}

export const writeLocal = (key, value) => localStorage.setItem(key, JSON.stringify(value));

/** Returns the saved copy of load()'s result if it is fresh enough, otherwise loads and saves it. */
export async function cached(key, load, maxAgeMs = WEEK_MS) {
  const hit = readLocal(key);
  if (hit && Date.now() - hit.at < maxAgeMs) return hit.data;
  const data = await load();
  try {
    writeLocal(key, { at: Date.now(), data });
  } catch {
    // Storage is full or blocked; the data still works for this visit.
  }
  return data;
}
