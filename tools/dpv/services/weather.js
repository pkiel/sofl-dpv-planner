// Live forecasts. All free, keyless and callable from the browser:
//   NOAA CO-OPS tide predictions, Open-Meteo wind and marine models, NWS active alerts.
// Shared by the planner and the nightly email job (tools/dpv/alerts).
import { floridaDate, TIME_ZONE } from "../../../shared/lib/time.js";
import { getJSON } from "../../../shared/lib/http.js";

const RETRIES = 2;
// Near the beach the closest model cell can have no wave data (Lauderdale-by-the-Sea, for one), so
// step offshore (east, since our coast faces east) until waves show up. Degrees of longitude.
const OFFSHORE_STEPS = [0, 0.05, 0.1, 0.2];

/** Turns Open-Meteo's column arrays into { "2026-12-20T09:00": { wave_height: 1.2, ... } }. */
function hoursByTime({ hourly }) {
  const { time, ...columns } = hourly;
  return Object.fromEntries(
    time.map((t, i) => [t, Object.fromEntries(Object.entries(columns).map(([name, values]) => [name, values[i]]))])
  );
}

const openMeteo = (url, { lat, lon, days }, params) =>
  getJSON(
    `${url}?${new URLSearchParams({ latitude: lat, longitude: lon, timezone: TIME_ZONE, forecast_days: days, ...params })}`,
    { retries: RETRIES }
  );

async function fetchWind(spot) {
  const json = await openMeteo("https://api.open-meteo.com/v1/forecast", spot, {
    hourly: "wind_speed_10m,wind_direction_10m,wind_gusts_10m,precipitation_probability,temperature_2m",
    daily: "sunrise,sunset",
    wind_speed_unit: "kn",
    temperature_unit: "fahrenheit"
  });
  const { time, sunrise, sunset } = json.daily;
  return {
    daylight: Object.fromEntries(time.map((date, i) => [date, { sunrise: sunrise[i], sunset: sunset[i] }])),
    hours: hoursByTime(json)
  };
}

async function fetchMarine(spot) {
  let nearest = null;
  for (const east of OFFSHORE_STEPS) {
    const json = await openMeteo(
      "https://marine-api.open-meteo.com/v1/marine",
      { ...spot, lon: spot.lon + east },
      {
        hourly:
          "wave_height,wave_direction,wave_period,sea_surface_temperature,ocean_current_velocity,ocean_current_direction",
        cell_selection: "sea",
        length_unit: "imperial",
        wind_speed_unit: "kn",
        temperature_unit: "fahrenheit"
      }
    );
    nearest ??= json;
    if (json.hourly.wave_height.some(v => v != null)) return hoursByTime(json);
  }
  return hoursByTime(nearest);
}

/** High and low tides from the start date, with Florida local times. */
async function fetchTides(station, startDate, days) {
  const json = await getJSON(
    "https://api.tidesandcurrents.noaa.gov/api/prod/datagetter?" +
      new URLSearchParams({
        product: "predictions",
        application: "sofl_dpv_planner",
        begin_date: startDate.replaceAll("-", ""),
        range: days * 24,
        datum: "MLLW",
        station,
        time_zone: "lst_ldt",
        units: "english",
        interval: "hilo",
        format: "json"
      }),
    { retries: RETRIES }
  );
  if (json.error) throw new Error(json.error.message || "tide error");
  return (json.predictions || []).map(p => ({
    time: p.t.replace(" ", "T"),
    height: parseFloat(p.v),
    type: p.type === "H" ? "High" : "Low"
  }));
}

/** Active NWS alerts with their start and end, so a warning only counts against the hours it covers. */
async function fetchAlerts({ lat, lon }, headers) {
  const url = `https://api.weather.gov/alerts/active?point=${lat.toFixed(4)},${lon.toFixed(4)}`;
  const json = await getJSON(url, { headers, retries: RETRIES });
  return (json.features || []).map(({ properties: p }) => ({
    event: p.event,
    headline: p.headline,
    from: Date.parse(p.onset || p.effective || p.sent) || 0,
    to: Date.parse(p.ends || p.expires) || Infinity
  }));
}

/** One record per hour, in the units the planner uses. */
function mergeHours(wind = {}, marine = {}) {
  const times = Object.keys(wind).length ? Object.keys(wind) : Object.keys(marine);
  return times.map(time => {
    const w = wind[time] || {};
    const m = marine[time] || {};
    return {
      time,
      windKn: w.wind_speed_10m,
      gustKn: w.wind_gusts_10m,
      windDir: w.wind_direction_10m,
      rainPct: w.precipitation_probability,
      airF: w.temperature_2m,
      waveFt: m.wave_height,
      waveDir: m.wave_direction,
      wavePeriod: m.wave_period,
      waterF: m.sea_surface_temperature,
      currentKn: m.ocean_current_velocity,
      currentDir: m.ocean_current_direction // direction the current flows toward
    };
  });
}

/**
 * Everything the planner knows about the coming days at a spot. A feed that fails is listed in `errors`
 * and the rest still load; `complete` is false when wind or seas are missing, so days can't be rated.
 *   hours     [{ time, windKn, waveFt, currentKn, ... }]
 *   daylight  { "2026-12-20": { sunrise, sunset } }
 *   tides     [{ time, height, type }] or null, running a day longer so the last evening has a next tide
 *   alerts    [{ event, headline, from, to }]
 */
export async function loadForecast({ lat, lon, tideStation }, { days = 7, headers } = {}) {
  const spot = { lat, lon, days };
  const feeds = {
    "NOAA tides": fetchTides(tideStation, floridaDate(), days + 1),
    "wind forecast": fetchWind(spot),
    "marine forecast": fetchMarine(spot),
    "NWS alerts": fetchAlerts(spot, headers)
  };
  const results = await Promise.allSettled(Object.values(feeds));
  const [tides, wind, marine, alerts] = results.map(r => r.value);
  return {
    hours: mergeHours(wind?.hours, marine),
    daylight: wind?.daylight || {},
    tides: tides || null,
    alerts: alerts || [],
    complete: !!wind && !!marine,
    errors: Object.keys(feeds).flatMap((name, i) =>
      results[i].reason ? [`${name} (${results[i].reason.message})`] : []
    )
  };
}
