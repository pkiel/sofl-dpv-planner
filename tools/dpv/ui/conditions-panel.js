// Conditions tab: the week at a glance, the call for your entry time, tides and hour by hour.
import { controls } from "../controls.js";
import { tideAt } from "../core/conditions.js";
import { DEFAULT_PREFS, diveWindows, windowSummary } from "../core/dive-windows.js";
import { entryHour, forecast, hourAtEntry, hoursOn, rateEntry, refreshForecast } from "../forecast.js";
import { $, html, nothing, render } from "../../../shared/lib/dom.js";
import { emit, on } from "../../../shared/lib/events.js";
import { compass, fmt, timeOfDay } from "../../../shared/lib/format.js";
import { clockHour, dayLabel, hourLabel, hourOf } from "../../../shared/lib/time.js";
import { trip } from "../trip.js";
import { alertPrefs } from "./alerts-dialog.js";

const WEEK_DAYS = 7;
const TABLE_HOURS = { first: 6, last: 19 };
const CHOOSE_ENTRY = "Choose an entry to see";

const muted = text => html`<span class="muted">${text}</span>`;
const alertBox = content => html`<div class="alert">${content}</div>`;

export function initConditionsPanel() {
  $("#btn-refresh").onclick = () => refreshForecast({ force: true });
  on("site site-name", renderSiteInfo);
  on("forecast-loading", () => {
    render(muted("Loading live data…"), $("#rating"));
    render(html`<span class="muted small">Loading the 7-day forecast…</span>`, $("#week"));
    render(nothing, $("#week-detail"));
  });
  on("forecast inputs alert-prefs", () => {
    if (!forecast) return;
    renderWeek();
    renderDay();
  });
  render(muted(`${CHOOSE_ENTRY} conditions.`), $("#rating"));
  render(html`<span class="muted small">${CHOOSE_ENTRY} the 7-day forecast.</span>`, $("#week"));
  $("#site-notes").textContent =
    "Tap a beach on the map or pick one above. You can also add a stop first and use a suggested entry.";
}

function renderSiteInfo() {
  const { name, notes, lat, lon, tideName, tideStation, buoy } = trip.site;
  const link = (text, url) => html`<a target="_blank" rel="noopener" href=${url}>${text}</a>`;
  $("#week-site").textContent = `at ${name}`;
  $("#site-notes").textContent = notes;
  $("#tide-station").textContent = `NOAA ${tideName} (${tideStation})`;
  render(
    html`${link("NOAA tide station", `https://tidesandcurrents.noaa.gov/noaatidepredictions.html?id=${tideStation}`)} ·
    ${link(`Live buoy ${buoy.toUpperCase()}`, `https://www.ndbc.noaa.gov/station_page.php?station=${buoy}`)} ·
    ${link("NWS forecast", `https://forecast.weather.gov/MapClick.php?lat=${lat}&lon=${lon}`)}`,
    $("#site-links")
  );
}

// ---------- Best days to dive ----------
function renderWeek() {
  if (!forecast.complete) {
    render(alertBox(`Couldn't load the 7-day forecast (${forecast.errors.join(", ")})`), $("#week"));
    return render(nothing, $("#week-detail"));
  }
  const days = diveWindows(forecast, trip.site, alertPrefs()).slice(0, WEEK_DAYS);
  render(days.map(dayButton), $("#week"));
  render(weekDetail(days), $("#week-detail"));
}

function dayButton(day) {
  const [weekday, monthDay] = dayLabel(day.date).split(", ");
  const classes = ["wday", day.date === controls.date && "sel", !day.allowedDay && "off"].filter(Boolean).join(" ");
  const hasWindow = day.level === "Good" || day.level === "Fair";
  return html`
    <button class=${classes} title="${day.level}: ${windowSummary(day, trip.site)}" @click=${() => pickDay(day)}>
      <span class="d">${weekday}</span><span class="n">${monthDay.split(" ")[1]}</span>
      <span class="dot ${day.level}"></span><span class="t">${hasWindow ? hourLabel(day.window.start) : "\u00a0"}</span>
    </button>`;
}

function pickDay({ date, window }) {
  controls.date = date;
  if (window) controls.time = clockHour(window.start);
  emit("inputs");
}

function weekDetail(days) {
  const chosen = days.find(d => d.date === controls.date);
  const good = days.filter(d => d.ok && d.allowedDay);
  const summary = day => `${windowSummary(day, trip.site)}.`;
  const reasons = chosen?.score > 0 ? `${chosen.window.reasons.join("; ")}.` : "";
  const wanted = (alertPrefs().minLevel ?? DEFAULT_PREFS.minLevel) === "Fair" ? "Good or Fair" : "Good";
  return html`
    ${chosen ? html`<strong>${dayLabel(chosen.date)}: ${chosen.level}.</strong> ${summary(chosen)} ${reasons}` : nothing}
    ${good.length && !chosen?.ok ? html`Best bet: <strong>${dayLabel(good[0].date)}</strong>, ${summary(good[0])}` : nothing}
    ${good.length ? nothing : muted(`No ${wanted} window this week on your dive days.`)}
    ${forecast.errors.length ? muted(`(Missing ${forecast.errors.join(", ")})`) : nothing}`;
}

// ---------- The chosen day ----------
function renderDay() {
  const { alerts, errors, daylight } = forecast;
  const tides = forecast.tides?.filter(t => t.time.startsWith(controls.date));
  const tide = forecast.tides && tideAt(forecast.tides, `${controls.date}T${controls.time}`);
  render(ratingCard(rateEntry()), $("#rating"));
  render(stats(hourAtEntry(), tide, daylight[controls.date]), $("#stats"));
  render(
    [
      ...alerts.map(a => alertBox(html`<strong>${a.event}</strong><br>${a.headline}`)),
      ...errors.map(e => alertBox(`Couldn't load ${e}`))
    ],
    $("#alerts")
  );
  render(tideList(tides, tide?.next), $("#tides"));
  render(hourTable(hoursOn(controls.date)), $("#hourly"));
}

const ratingCard = ({ level, reasons }) => html`
  <div class="badge ${level}">${level}</div>
  <div><strong>At ${controls.time} entry</strong><ul>${reasons.map(r => html`<li>${r}</li>`)}</ul></div>`;

function stats(h, tide, sun) {
  const localTime = local => timeOfDay(new Date(local));
  const stat = (label, value, note = "") => html`
    <div class="stat"><div class="k">${label}</div><div class="v">${value}</div><div class="s">${note}</div></div>`;
  return [
    stat("Wind", `${fmt(h.windKn)} kn`, `from ${compass(h.windDir)}, gusts ${fmt(h.gustKn)}`),
    stat("Seas", `${fmt(h.waveFt, 1)} ft`, `${fmt(h.wavePeriod)} s from ${compass(h.waveDir)}`),
    stat("Current", `${fmt(h.currentKn, 1)} kn`, `flowing ${compass(h.currentDir)} (model)`),
    stat("Water", `${fmt(h.waterF)}°F`, `air ${fmt(h.airF)}°F`),
    tide
      ? stat(
          "Tide",
          `${fmt(tide.height, 1)} ft`,
          `${tide.rising ? "rising" : "falling"}, ${tide.next.type.toLowerCase()} at ${localTime(tide.next.time)}`
        )
      : stat("Tide", "–"),
    sun ? stat("Daylight", localTime(sun.sunrise), `sunset ${localTime(sun.sunset)}`) : stat("Daylight", "–")
  ];
}

function tideList(tides, next) {
  if (!tides) return html`<li class="muted">No tide data</li>`;
  return html`
    ${tides.map(
      t => html`
        <li class=${t === next ? "now" : ""}>
          <span>${t.type}</span><span>${timeOfDay(new Date(t.time))}</span><span>${fmt(t.height, 1)} ft</span>
        </li>`
    )}
    ${trip.site.inlet ? html`<li class="small muted">Inlet site: slack at the dive site lags the ocean station.</li>` : nothing}`;
}

function hourTable(hours) {
  const daytime = hours.filter(h => hourOf(h.time) >= TABLE_HOURS.first && hourOf(h.time) <= TABLE_HOURS.last);
  const row = h => html`
    <tr class=${hourOf(h.time) === entryHour() ? "sel" : ""}>
      <td>${hourLabel(hourOf(h.time))}</td>
      <td>${fmt(h.windKn)} ${compass(h.windDir)}</td>
      <td>${fmt(h.gustKn)}</td>
      <td>${fmt(h.waveFt, 1)}</td>
      <td>${fmt(h.currentKn, 1)} ${compass(h.currentDir)}</td>
      <td>${fmt(h.rainPct)}%</td>
    </tr>`;
  return html`
    <thead>
      <tr><th>Time</th><th>Wind kn</th><th>Gust</th><th>Seas ft</th><th>Current kn</th><th>Rain</th></tr>
    </thead>
    <tbody>${daytime.map(row)}</tbody>`;
}
