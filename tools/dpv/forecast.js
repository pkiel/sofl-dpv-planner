// The forecast for the chosen entry: a week of hours, tides and alerts, loaded once per spot.
import { controls } from "./controls.js";
import { rateConditions } from "./core/conditions.js";
import { emit } from "../../shared/lib/events.js";
import { loadForecast } from "./services/weather.js";
import { trip } from "./trip.js";

const DAYS = 8; // today plus the 7 days the date picker allows
const MAX_AGE_MS = 10 * 60e3;
const loaded = new Map(); // spot -> { at, promise }

/** The last forecast that arrived, or null before the first. */
export let forecast = null;

/** Loads the forecast for the trip's site, reusing a recent one unless told to refresh. */
export async function refreshForecast({ force = false } = {}) {
  const { site } = trip;
  if (!site) return;
  const spot = `${site.tideStation}:${site.lat.toFixed(3)},${site.lon.toFixed(3)}`;
  const hit = loaded.get(spot);
  if (force || !hit || Date.now() - hit.at > MAX_AGE_MS) {
    loaded.set(spot, { at: Date.now(), promise: loadForecast(site, { days: DAYS }) });
  }
  emit("forecast-loading");
  const data = await loaded.get(spot).promise;
  if (data.errors.length) loaded.delete(spot); // try the missing feeds again next time
  if (trip.site !== site) return; // the diver has moved on to another entry
  forecast = data;
  emit("forecast");
}

/** The entry time rounded to the hour, 0-23. */
export function entryHour() {
  const [h, m] = controls.time.split(":").map(Number);
  return Math.min(23, h + (m >= 30 ? 1 : 0));
}

export const hoursOn = date => forecast?.hours.filter(h => h.time.startsWith(date)) ?? [];

/** Wind, seas and current at the chosen date and time; empty while nothing is loaded. */
export const hourAtEntry = () => hoursOn(controls.date)[entryHour()] ?? {};

export const rateEntry = () => rateConditions({ ...hourAtEntry(), alerts: forecast?.alerts });
