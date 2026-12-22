// The nightly dive-window check: who gets an email, and about which days.
// Shared by the Supabase Edge Function (supabase/functions/dive-alerts) and local test runs.
// No secrets live here; the caller passes in the database key and the mail sender.
import { LEVELS } from "../../js/core/conditions.js";
import { diveWindows } from "../../js/core/dive-windows.js";
import { customSite, SITES } from "../../js/core/sites.js";
import { floridaDate, floridaHour, weekday } from "../../js/lib/time.js";
import { loadForecast } from "../../js/services/weather.js";
import { dailyEmail, weeklyEmail } from "./email.js";

const SITE_URL = "https://dive.patrickmkiel.com";
const HEADERS = { "User-Agent": "dive-forecast-alerts" }; // NWS asks scripts to identify themselves
const LAST_RUN_HOUR = 4;
const DROPPED = "dropped"; // told about a day that later got worse

/**
 * Runs one night's check.
 *   supabaseUrl, dbKey  project URL and a secret (service role) key
 *   send({ to, subject, text, html })  sends one email
 *   dry        draft emails into the log and change nothing
 *   force      ignore the midnight and once-a-night guards
 *   onlyEmail  check only this diver
 * Returns { lines, sent, failed }.
 */
export async function runAlerts({
  supabaseUrl,
  dbKey,
  send,
  siteUrl,
  dry = false,
  force = false,
  onlyEmail = "",
  now = new Date()
}) {
  const result = { lines: [], sent: 0, failed: 0 };
  const log = line => {
    result.lines.push(line);
    console.log(line);
  };
  const today = floridaDate(now);
  const hour = floridaHour(now);
  const baseUrl = (siteUrl || SITE_URL).replace(/\/$/, "");

  // The schedule fires at 04:05 and 05:05 UTC so one run lands just after midnight in both EST and EDT.
  if (!force && hour > LAST_RUN_HOUR) {
    log(`It's ${hour}:00 in Florida, not just after midnight. Nothing to do.`);
    return result;
  }

  const db = database(supabaseUrl, dbKey);
  const divers = (await db("forecast_alerts?enabled=eq.true&select=*"))
    .filter(diver => !onlyEmail || diver.email.toLowerCase() === onlyEmail.toLowerCase())
    .filter(diver => force || diver.last_run_on !== today);
  log(`${divers.length} diver(s) to check for ${today}${dry ? " (dry run)" : ""}`);
  if (!divers.length) return result;

  const watchedPlans = await loadWatchedPlans(db, divers);
  const spotsByDiver = new Map(divers.map(diver => [diver, [...watchedBeaches(diver), ...watchedPlans(diver)]]));
  const forecasts = await loadForecasts([...spotsByDiver.values()].flat(), log);

  for (const [diver, spots] of spotsByDiver) {
    try {
      const weeks = spots
        .filter(spot => forecasts.has(spotKey(spot)))
        .map(spot => ({ spot, days: diveWindows(forecasts.get(spotKey(spot)), spot, preferences(diver)) }));
      if (!weeks.length) {
        log(`${diver.email}: no forecast for their sites or plans, skipped`);
        continue;
      }
      const { mail, notified } = checkDiver(diver, weeks, { today, siteUrl: baseUrl });
      if (!mail) log(`${diver.email}: nothing new`);
      else if (dry) log(`\n--- To: ${diver.email}\nSubject: ${mail.subject}\n${mail.text}\n`);
      else {
        await send({ to: diver.email, ...mail });
        log(`${diver.email}: sent "${mail.subject}"`);
      }
      if (mail) result.sent++;
      if (!dry) {
        await db(`forecast_alerts?user_id=eq.${diver.user_id}`, {
          method: "PATCH",
          headers: { Prefer: "return=minimal" },
          body: JSON.stringify({ notified, last_run_on: today })
        });
      }
    } catch (err) {
      result.failed++;
      log(`${diver.email}: ${err.message}`);
    }
  }
  log(`Done: ${result.sent} email(s)${dry ? " drafted" : " sent"}, ${result.failed} failed.`);
  return result;
}

/** A minimal client for the project's REST API. */
function database(supabaseUrl, key) {
  const headers = { apikey: key, "Content-Type": "application/json" };
  if (key.startsWith("eyJ")) headers.Authorization = `Bearer ${key}`; // legacy JWT service_role key
  return async (path, options = {}) => {
    const res = await fetch(`${supabaseUrl}/rest/v1/${path}`, {
      ...options,
      headers: { ...headers, ...options.headers }
    });
    if (!res.ok) throw new Error(`Supabase ${res.status}: ${await res.text()}`);
    return res.status === 204 ? null : res.json();
  };
}

const preferences = diver => ({
  minLevel: diver.min_level,
  earliest: diver.earliest_hour,
  latest: diver.latest_hour,
  minHours: diver.min_hours,
  days: diver.dive_days
});

// ---------- Spots to check ----------
const watchedBeaches = diver => (diver.sites || []).map(id => SITES.find(s => s.id === id)).filter(Boolean);

/** Loads every watched plan once. Returns a function giving a diver's plans: their own and ones shared with them. */
async function loadWatchedPlans(db, divers) {
  const ids = [...new Set(divers.flatMap(diver => diver.plan_ids || []))];
  if (!ids.length) return () => [];
  const list = `(${ids.join(",")})`; // uuids, checked by the column type
  const [plans, shares] = await Promise.all([
    db(`dive_plans?id=in.${list}&select=id,user_id,name,site`),
    db(`plan_shares?plan_id=in.${list}&select=plan_id,shared_with`)
  ]);
  const canSee = (diver, plan) =>
    plan.user_id === diver.user_id || shares.some(s => s.plan_id === plan.id && s.shared_with === diver.user_id);
  const hasLocation = ({ site }) => Number.isFinite(+site?.lat) && Number.isFinite(+site?.lon);
  return diver =>
    (diver.plan_ids || [])
      .map(id => plans.find(plan => plan.id === id))
      .filter(plan => plan && hasLocation(plan) && canSee(diver, plan))
      .map(planSpot);
}

/** A plan is forecast at its own entry point, with the tide station and inlet rule of the beach it started from. */
function planSpot({ id, name, site }) {
  const [lat, lon] = [+site.lat, +site.lon];
  const beach = SITES.find(s => s.id === site.id) || customSite(lat, lon);
  return { ...beach, id: `plan:${id}`, planId: id, name: `${name} (dive plan)`, lat, lon };
}

const spotKey = ({ lat, lon, tideStation }) => `${lat.toFixed(3)},${lon.toFixed(3)},${tideStation}`;

/** One forecast per spot, shared by everyone watching it. Spots whose forecast failed are left out. */
async function loadForecasts(spots, log) {
  const unique = new Map(spots.map(spot => [spotKey(spot), spot]));
  const forecasts = new Map();
  await Promise.all(
    [...unique].map(async ([key, spot]) => {
      const forecast = await loadForecast(spot, { headers: HEADERS });
      if (forecast.complete) forecasts.set(key, { ...forecast, tides: forecast.tides || [] });
      else log(`Forecast failed for ${spot.name}: ${forecast.errors.join(", ")}`);
    })
  );
  return forecasts;
}

// ---------- One diver ----------
/**
 * Works out tonight's email for a diver, if any, and what to remember they were told.
 *   weeks  [{ spot, days }] from diveWindows()
 */
export function checkDiver(diver, weeks, { today, siteUrl }) {
  const told = diver.notified || {};
  const toldLevel = (spot, day) => told[`${spot.id}|${day.date}`];
  const pickDays = (sections, keep) =>
    sections
      .map(({ spot, days }) => ({ spot, days: days.filter(day => keep(spot, day)) }))
      .filter(({ days }) => days.length);

  const good = pickDays(weeks, (spot, day) => day.ok && day.allowedDay);
  // New: not emailed before for that spot and day, or it got better (Fair to Good).
  const fresh = pickDays(good, (spot, day) => {
    const was = toldLevel(spot, day);
    return !was || was === DROPPED || LEVELS.indexOf(day.level) < LEVELS.indexOf(was);
  });
  // Days we said were good that have since dropped below their bar.
  const dropped = weeks.flatMap(({ spot, days }) =>
    days
      .map(day => ({ spot, day, was: toldLevel(spot, day) }))
      .filter(({ day, was }) => was && was !== DROPPED && day.allowedDay && !day.ok && day.score >= 0)
  );

  const weeklyDue = diver.weekly && weekday(today) === diver.weekly_day;
  const nightly = !diver.daily ? [] : diver.only_new ? fresh : good;
  const sections = weeklyDue ? good : nightly;
  let mail = null;
  if (weeklyDue) mail = weeklyEmail({ siteUrl, sections, dropped, outlook: weeks });
  else if (nightly.length || (diver.daily && dropped.length)) {
    mail = dailyEmail({ siteUrl, sections, dropped, onlyNew: diver.only_new });
  }

  const notified = Object.fromEntries(Object.entries(told).filter(([key]) => key.split("|")[1] >= today));
  if (mail) {
    for (const { spot, days } of sections) for (const day of days) notified[`${spot.id}|${day.date}`] = day.level;
    for (const { spot, day } of dropped) notified[`${spot.id}|${day.date}`] = DROPPED;
  }
  return { mail, notified };
}
