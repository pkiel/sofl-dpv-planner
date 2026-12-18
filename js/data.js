// Live data feeds. All are free, keyless and callable from the browser.
//  - NOAA CO-OPS tide predictions
//  - Open-Meteo weather (wind) and marine (waves, swell, water temp, ocean current)
//  - NWS active alerts
const TZ = "America/New_York";

async function getJSON(url, tries = 3) {
  const res = await fetch(url);
  // Free APIs rate-limit busy shared servers now and then; wait a moment and retry.
  if ((res.status === 429 || res.status >= 500) && tries > 1) {
    await new Promise(r => setTimeout(r, 1500 * (4 - tries)));
    return getJSON(url, tries - 1);
  }
  if (!res.ok) throw new Error(`${new URL(url).host} returned ${res.status}`);
  return res.json();
}

export function toKnots(v, unit) {
  if (v == null) return null;
  const u = (unit || "").toLowerCase();
  if (u.includes("kn")) return v;
  if (u.includes("km")) return v / 1.852;
  if (u.includes("m/s")) return v * 1.943844;
  if (u.includes("mp")) return v * 0.868976;
  return v;
}
export function toFeet(v, unit) {
  if (v == null) return null;
  return (unit || "").trim() === "m" ? v * 3.28084 : v;
}
export function toF(v, unit) {
  if (v == null) return null;
  return (unit || "").includes("C") ? v * 9 / 5 + 32 : v;
}

export async function fetchTides(station, dateStr) {
  const begin = dateStr.replaceAll("-", "");
  const url = "https://api.tidesandcurrents.noaa.gov/api/prod/datagetter?" + new URLSearchParams({
    product: "predictions", application: "sofl_dpv_planner", begin_date: begin, range: "48",
    datum: "MLLW", station, time_zone: "lst_ldt", units: "english", interval: "hilo", format: "json"
  });
  const json = await getJSON(url);
  if (json.error) throw new Error(json.error.message || "NOAA tide error");
  return (json.predictions || []).map(p => ({
    time: new Date(p.t.replace(" ", "T")), // station local time, same as the browser's for South Florida users
    height: parseFloat(p.v),
    type: p.type === "H" ? "High" : "Low"
  }));
}

// Tide height at a moment, using cosine interpolation between highs and lows.
export function tideAt(events, when) {
  for (let i = 0; i < events.length - 1; i++) {
    const a = events[i], b = events[i + 1];
    if (when >= a.time && when <= b.time) {
      const f = (when - a.time) / (b.time - a.time);
      const height = a.height + (b.height - a.height) * (1 - Math.cos(Math.PI * f)) / 2;
      return { height, rising: b.height > a.height, next: b, prev: a };
    }
  }
  return null;
}

export async function fetchWeather(lat, lon, dateStr) {
  const url = "https://api.open-meteo.com/v1/forecast?" + new URLSearchParams({
    latitude: lat, longitude: lon, timezone: TZ, start_date: dateStr, end_date: dateStr,
    hourly: "wind_speed_10m,wind_direction_10m,wind_gusts_10m,precipitation_probability,temperature_2m",
    daily: "sunrise,sunset", wind_speed_unit: "kn", temperature_unit: "fahrenheit"
  });
  const j = await getJSON(url);
  const h = j.hourly, u = j.hourly_units;
  return {
    sunrise: j.daily?.sunrise?.[0], sunset: j.daily?.sunset?.[0],
    hours: h.time.map((t, i) => ({
      time: t,
      windKn: toKnots(h.wind_speed_10m[i], u.wind_speed_10m),
      gustKn: toKnots(h.wind_gusts_10m[i], u.wind_gusts_10m),
      windDir: h.wind_direction_10m[i],
      rainPct: h.precipitation_probability?.[i] ?? null,
      airF: toF(h.temperature_2m[i], u.temperature_2m)
    }))
  };
}

// Open-Meteo marine data for a spot. Near the beach the nearest model cell can be one with no wave data
// (Lauderdale-by-the-Sea, for one), so step offshore (east, since our coast faces east) until waves show up.
export async function fetchMarineJSON(lat, lon, params) {
  let first = null;
  for (const east of [0, 0.05, 0.1, 0.2]) {
    const j = await getJSON("https://marine-api.open-meteo.com/v1/marine?" + new URLSearchParams({
      latitude: lat, longitude: lon + east, timezone: TZ, cell_selection: "sea", ...params
    }));
    first ??= j;
    if ((j.hourly?.wave_height || []).some(v => v != null)) return j;
  }
  return first;
}

export async function fetchMarine(lat, lon, dateStr) {
  const j = await fetchMarineJSON(lat, lon, {
    start_date: dateStr, end_date: dateStr,
    hourly: "wave_height,wave_direction,wave_period,swell_wave_height,swell_wave_period,sea_surface_temperature,ocean_current_velocity,ocean_current_direction",
    length_unit: "imperial", wind_speed_unit: "kn", temperature_unit: "fahrenheit"
  });
  const h = j.hourly, u = j.hourly_units;
  return {
    hours: h.time.map((t, i) => ({
      time: t,
      waveFt: toFeet(h.wave_height[i], u.wave_height),
      waveDir: h.wave_direction[i],
      wavePeriod: h.wave_period[i],
      swellFt: toFeet(h.swell_wave_height[i], u.swell_wave_height),
      swellPeriod: h.swell_wave_period[i],
      waterF: toF(h.sea_surface_temperature[i], u.sea_surface_temperature),
      currentKn: toKnots(h.ocean_current_velocity[i], u.ocean_current_velocity),
      currentDir: h.ocean_current_direction[i] // direction the current flows toward
    }))
  };
}

export async function fetchAlerts(lat, lon) {
  const j = await getJSON(`https://api.weather.gov/alerts/active?point=${lat.toFixed(4)},${lon.toFixed(4)}`);
  return (j.features || []).map(f => ({
    event: f.properties.event, headline: f.properties.headline, severity: f.properties.severity
  }));
}

export function compass(deg) {
  if (deg == null) return "–";
  const pts = ["N", "NNE", "NE", "ENE", "E", "ESE", "SE", "SSE", "S", "SSW", "SW", "WSW", "W", "WNW", "NW", "NNW"];
  return pts[Math.round(((deg % 360) + 360) % 360 / 22.5) % 16];
}

// Simple go / marginal / no-go call for an east-facing South Florida beach.
export function rateConditions({ windKn, gustKn, windDir, waveFt, currentKn, alerts = [] }) {
  if (windKn == null && waveFt == null && currentKn == null && !alerts?.length) {
    return { level: "Unknown", score: -1, reasons: ["No forecast data loaded yet"] };
  }
  const reasons = [];
  let score = 0; // 0 good, 1 fair, 2 poor
  const bump = (lvl, msg) => { score = Math.max(score, lvl); reasons.push(msg); };
  const onshore = windDir != null && windDir >= 30 && windDir <= 150; // wind from the NE through SE
  if (waveFt != null) {
    if (waveFt >= 4) bump(2, `Seas ${waveFt.toFixed(1)} ft make shore entries rough`);
    else if (waveFt >= 2.5) bump(1, `Seas ${waveFt.toFixed(1)} ft, expect surge and a sporty entry`);
  }
  if (windKn != null) {
    const lim = onshore ? [12, 18] : [15, 22];
    if (windKn >= lim[1]) bump(2, `Wind ${windKn.toFixed(0)} kn${onshore ? " onshore" : ""}`);
    else if (windKn >= lim[0]) bump(1, `Wind ${windKn.toFixed(0)} kn${onshore ? " onshore" : ""}`);
  }
  if (gustKn != null && gustKn >= 25) bump(1, `Gusts to ${gustKn.toFixed(0)} kn`);
  if (currentKn != null) {
    if (currentKn >= 1.5) bump(2, `Current ${currentKn.toFixed(1)} kn is near or above a scooter's margin`);
    else if (currentKn >= 0.8) bump(1, `Current ${currentKn.toFixed(1)} kn, plan your heading into it`);
  }
  for (const a of alerts || []) {
    if (/gale|storm|hurricane|tropical|hazardous seas/i.test(a.event)) bump(2, `${a.event} in effect`);
    else if (/small craft|rip current|high surf|marine|coastal/i.test(a.event)) bump(1, `${a.event} in effect`);
  }
  if (!reasons.length) reasons.push("Calm seas, light wind and mild current");
  return { level: ["Good", "Fair", "Poor"][score], score, reasons };
}
