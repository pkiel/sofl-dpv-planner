// 7-day dive windows: when the weather lets you do the dive.
// Shared by the planner (browser) and the nightly email job (scripts/alerts/send-alerts.mjs, Node 20+).
// Uses the same free, keyless feeds and the same Good / Fair / Poor rules as the Conditions tab.
import { rateConditions, toKnots, toFeet, toF, fetchMarineJSON } from "./data.js";

const TZ = "America/New_York";
export const LEVELS = ["Good", "Fair", "Poor"];
export const DEFAULT_PREFS = {
  minLevel: "Good",   // "Good" or "Fair": the worst call you'd still dive in
  earliest: 7,        // first entry hour you'd consider (local, 24 h)
  latest: 16,         // last entry hour you'd consider
  minHours: 2,        // a window has to stay at that level this many hours in a row
  days: [0, 1, 2, 3, 4, 5, 6] // days of the week you can dive, 0 = Sunday
};

async function getJSON(url, headers, tries = 3) {
  const res = await fetch(url, headers ? { headers } : undefined);
  if ((res.status === 429 || res.status >= 500) && tries > 1) {
    await new Promise(r => setTimeout(r, 1500 * (4 - tries)));
    return getJSON(url, headers, tries - 1);
  }
  if (!res.ok) throw new Error(`${new URL(url).host} returned ${res.status}`);
  return res.json();
}

const z = n => String(n).padStart(2, "0");
export function localDate(d = new Date()) {
  // Calendar date in Florida, whatever the machine's time zone is.
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit" })
    .formatToParts(d).map(x => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day}`;
}
export function addDays(dateStr, n) {
  const d = new Date(dateStr + "T12:00:00Z");
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
export function weekday(dateStr) { return new Date(dateStr + "T12:00:00Z").getUTCDay(); }

// "Sat Dec 20"
export function dayLabel(dateStr, { long = false } = {}) {
  return new Date(dateStr + "T12:00:00Z").toLocaleDateString("en-US", { timeZone: "UTC", weekday: long ? "long" : "short", month: "short", day: "numeric" });
}
// 9 -> "9 AM", 13.5 -> "1:30 PM"
export function hourLabel(h) {
  const hh = Math.floor(h), mm = Math.round((h - hh) * 60);
  const ap = hh >= 12 ? "PM" : "AM", h12 = ((hh + 11) % 12) + 1;
  return mm ? `${h12}:${z(mm)} ${ap}` : `${h12} ${ap}`;
}
const hourOf = s => { const [, t] = s.split("T"); const [h, m] = t.split(":").map(Number); return h + m / 60; };

// One week of hourly wind, seas, current and daylight for a spot. Times are Florida local strings ("2026-12-20T09:00").
export async function fetchWeek(lat, lon, days = 7) {
  const common = { latitude: lat, longitude: lon, timezone: TZ, forecast_days: days };
  const [w, m] = await Promise.all([
    getJSON("https://api.open-meteo.com/v1/forecast?" + new URLSearchParams({
      ...common,
      hourly: "wind_speed_10m,wind_direction_10m,wind_gusts_10m,precipitation_probability",
      daily: "sunrise,sunset", wind_speed_unit: "kn"
    })),
    fetchMarineJSON(lat, lon, {
      forecast_days: days,
      hourly: "wave_height,wave_period,sea_surface_temperature,ocean_current_velocity",
      length_unit: "imperial", temperature_unit: "fahrenheit"
    })
  ]);
  const mh = m.hourly, mu = m.hourly_units, wh = w.hourly, wu = w.hourly_units;
  const marineAt = new Map(mh.time.map((t, i) => [t, i]));
  const hours = wh.time.map((t, i) => {
    const j = marineAt.get(t);
    return {
      time: t,
      windKn: toKnots(wh.wind_speed_10m[i], wu.wind_speed_10m),
      gustKn: toKnots(wh.wind_gusts_10m[i], wu.wind_gusts_10m),
      windDir: wh.wind_direction_10m[i],
      rainPct: wh.precipitation_probability?.[i] ?? null,
      waveFt: j == null ? null : toFeet(mh.wave_height[j], mu.wave_height),
      wavePeriod: j == null ? null : mh.wave_period[j],
      waterF: j == null ? null : toF(mh.sea_surface_temperature[j], mu.sea_surface_temperature),
      currentKn: j == null ? null : toKnots(mh.ocean_current_velocity[j], mu.ocean_current_velocity)
    };
  });
  const daylight = Object.fromEntries((w.daily?.time || []).map((d, i) => [d, { sunrise: w.daily.sunrise[i], sunset: w.daily.sunset[i] }]));
  return { hours, daylight };
}

// High and low tides for the week, as Florida local strings.
export async function fetchWeekTides(station, startDate, days = 7) {
  const url = "https://api.tidesandcurrents.noaa.gov/api/prod/datagetter?" + new URLSearchParams({
    product: "predictions", application: "sofl_dpv_planner", begin_date: startDate.replaceAll("-", ""), range: String(days * 24),
    datum: "MLLW", station, time_zone: "lst_ldt", units: "english", interval: "hilo", format: "json"
  });
  const j = await getJSON(url);
  if (j.error) throw new Error(j.error.message || "NOAA tide error");
  return (j.predictions || []).map(p => ({ time: p.t.replace(" ", "T"), height: parseFloat(p.v), type: p.type === "H" ? "High" : "Low" }));
}

// Active NWS alerts with their start and end, so a warning only counts against the hours it covers.
export async function fetchTimedAlerts(lat, lon, headers) {
  const j = await getJSON(`https://api.weather.gov/alerts/active?point=${lat.toFixed(4)},${lon.toFixed(4)}`, headers);
  return (j.features || []).map(f => ({
    event: f.properties.event, headline: f.properties.headline,
    from: Date.parse(f.properties.onset || f.properties.effective || f.properties.sent) || 0,
    to: Date.parse(f.properties.ends || f.properties.expires) || Infinity
  }));
}

// Everything for one spot: { daylight, hours, tides, alerts, errors }.
export async function loadWeek(site, { days = 7, headers } = {}) {
  const start = localDate();
  const [wk, tides, alerts] = await Promise.allSettled([
    fetchWeek(site.lat, site.lon, days),
    site.tideStation ? fetchWeekTides(site.tideStation, start, days) : Promise.resolve([]),
    fetchTimedAlerts(site.lat, site.lon, headers)
  ]);
  if (wk.status === "rejected") throw wk.reason;
  return {
    ...wk.value,
    tides: tides.value || [],
    alerts: alerts.value || [],
    errors: [["tides", tides], ["NWS alerts", alerts]].filter(([, r]) => r.status === "rejected").map(([s, r]) => `${s}: ${r.reason.message}`)
  };
}

// Absolute time of a Florida local "YYYY-MM-DDTHH:MM" string, without trusting the machine's time zone.
function floridaMs(local) {
  const guess = Date.parse(local + ":00Z");
  for (const offH of [5, 4]) {
    const ms = guess + offH * 3600e3;
    const back = new Intl.DateTimeFormat("sv-SE", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(ms)).replace(" ", "T");
    if (back === local.slice(0, 16)) return ms;
  }
  return guess + 5 * 3600e3;
}

/**
 * Rate every daylight entry hour of the week and find each day's best dive window.
 * Returns [{ date, level, score, window: { start, end, hours, worst, reasons, maxWindKn, maxWaveFt, maxCurrentKn, waterF }, highs: [...], allowedDay }]
 * site.inlet: only hours within 90 minutes of a daylight high tide count (dive the high slack).
 */
export function diveWindows(week, site = {}, prefs = {}) {
  const p = { ...DEFAULT_PREFS, ...prefs };
  const maxScore = p.minLevel === "Fair" ? 1 : 0;
  const byDay = new Map();
  for (const h of week.hours) {
    const d = h.time.slice(0, 10);
    if (!byDay.has(d)) byDay.set(d, []);
    byDay.get(d).push(h);
  }
  const out = [];
  for (const [date, hours] of byDay) {
    const dl = week.daylight[date];
    const first = Math.max(p.earliest, dl ? Math.ceil(hourOf(dl.sunrise) + 0.5) : 7);   // enter 30 min after sunrise or later
    const last = Math.min(p.latest, dl ? Math.floor(hourOf(dl.sunset) - 1.5) : 16);    // be out before sunset
    const highs = week.tides.filter(t => t.type === "High" && t.time.startsWith(date)).map(t => ({ hour: hourOf(t.time), height: t.height }));
    const rated = hours
      .filter(h => { const x = hourOf(h.time); return x >= first && x <= last; })
      .filter(h => !site.inlet || highs.some(t => Math.abs(t.hour - hourOf(h.time)) <= 1.5))
      .map(h => {
        const ms = floridaMs(h.time);
        const alerts = (week.alerts || []).filter(a => ms >= a.from && ms <= a.to);
        return { ...h, hour: hourOf(h.time), r: rateConditions({ ...h, alerts }) };
      });

    // Runs of back-to-back hours at or better than each level.
    const runsAt = lim => {
      const runs = []; let cur = [];
      for (const h of rated) {
        const ok = h.r.score >= 0 && h.r.score <= lim && (!cur.length || h.hour - cur[cur.length - 1].hour <= 1.01);
        if (ok) cur.push(h);
        else { if (cur.length) runs.push(cur); cur = h.r.score >= 0 && h.r.score <= lim ? [h] : []; }
      }
      if (cur.length) runs.push(cur);
      return runs.filter(r => r.length >= Math.max(1, p.minHours));
    };
    let level = 2, best = null;
    for (const lim of [0, 1]) {
      const runs = runsAt(lim);
      if (runs.length) {
        level = lim;
        // Longest run wins; ties go to the one with a high tide in it (better visibility on our reefs).
        const tideIn = r => highs.some(t => t.hour >= r[0].hour - 0.5 && t.hour <= r[r.length - 1].hour + 0.5) ? 1 : 0;
        best = runs.sort((a, b) => b.length - a.length || tideIn(b) - tideIn(a) || a[0].hour - b[0].hour)[0];
        break;
      }
    }
    // No window long enough: show the least bad hour so the day still explains itself.
    if (!best && rated.length) best = [rated.slice().sort((a, b) => a.r.score - b.r.score)[0]];
    const worst = best ? best.reduce((a, b) => (b.r.score > a.r.score ? b : a)) : null;
    const max = k => { const v = (best || []).map(h => h[k]).filter(x => x != null); return v.length ? Math.max(...v) : null; };
    out.push({
      date,
      level: rated.length ? LEVELS[level] : "Unknown",
      score: rated.length ? level : -1,
      ok: rated.length > 0 && level <= maxScore,
      allowedDay: p.days.includes(weekday(date)),
      highs,
      window: best && {
        start: best[0].hour, end: best[best.length - 1].hour, hours: best.length, // entry hours, first and last
        reasons: worst.r.reasons, maxWindKn: max("windKn"), maxWaveFt: max("waveFt"), maxCurrentKn: max("currentKn"),
        waterF: best[0].waterF
      }
    });
  }
  return out;
}

// One line for a window: "Enter 8 AM – 11 AM · wind ≤ 9 kn · seas ≤ 1.6 ft · current ≤ 0.4 kn · high tide 9:42 AM"
export function windowSummary(day, site = {}) {
  const w = day.window;
  if (!w) return site.inlet ? "No high slack in daylight inside your time range" : "No daylight hours in your time range";
  const f = (v, d = 0) => v == null ? "–" : v.toFixed(d);
  const tide = day.highs.find(t => t.hour >= w.start - 1 && t.hour <= w.end + 1);
  return [
    w.end > w.start ? `Enter ${hourLabel(w.start)} – ${hourLabel(w.end)}` : `Enter around ${hourLabel(w.start)}`,
    `wind ≤ ${f(w.maxWindKn)} kn`, `seas ≤ ${f(w.maxWaveFt, 1)} ft`, `current ≤ ${f(w.maxCurrentKn, 1)} kn`,
    tide ? `high tide ${hourLabel(tide.hour)}` : null
  ].filter(Boolean).join(" · ");
}
