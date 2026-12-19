// Dive-window alert emails: the part shared by the Supabase Edge Function (supabase/functions/dive-alerts)
// and local test runs. No secrets live here; the caller passes in the database key and the mail sender.
import { SITES, customSite } from "../../js/sites.js";
import { loadWeek, diveWindows, windowSummary, dayLabel, hourLabel, localDate, weekday, LEVELS } from "../../js/forecast.js";

const UA = { "User-Agent": "dive-forecast-alerts" }; // NWS asks scripts to identify themselves

// ---------- Email ----------
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const COLOR = { Good: "#16a34a", Fair: "#d97706", Poor: "#dc2626", Unknown: "#64748b" };
const shortName = s => s.name.replace(/ \(.*\)$/, "");
const hhmm = h => `${String(Math.floor(h)).padStart(2, "0")}:00`;
let SITE_URL = "https://dive.patrickmkiel.com";
const dayLink = (site, d) => `${SITE_URL}/?${site.planId ? `plan=${encodeURIComponent(site.planId)}` : `site=${encodeURIComponent(site.id)}`}&date=${d.date}${d.window ? `&time=${hhmm(d.window.start)}` : ""}`;
const badge = lvl => `<span style="display:inline-block;padding:1px 8px;border-radius:999px;background:${COLOR[lvl]};color:#fff;font-size:12px;font-weight:700">${esc(lvl)}</span>`;

function windowRow(site, d) {
  return `<tr>
    <td style="padding:6px 10px 6px 0;white-space:nowrap;vertical-align:top"><a href="${dayLink(site, d)}" style="color:#0e7490;font-weight:600;text-decoration:none">${esc(dayLabel(d.date))}</a></td>
    <td style="padding:6px 10px 6px 0;vertical-align:top">${badge(d.level)}</td>
    <td style="padding:6px 0;color:#334155;font-size:13px">${esc(windowSummary(d, site))}${d.score > 0 && d.window ? `<br><span style="color:#64748b">${esc(d.window.reasons.join("; "))}</span>` : ""}</td>
  </tr>`;
}

function emailHTML({ intro, sections, downgrades, outlook }) {
  const blocks = sections.map(({ site, days }) => `
    <h3 style="margin:18px 0 4px;font-size:15px">${esc(site.name)}</h3>
    <table style="border-collapse:collapse;font-size:14px">${days.map(d => windowRow(site, d)).join("")}</table>`).join("");
  const down = downgrades.length ? `
    <h3 style="margin:18px 0 4px;font-size:15px">No longer looking good</h3>
    <ul style="margin:0;padding-left:18px;color:#334155;font-size:14px">${downgrades.map(({ site, d, was }) =>
      `<li><a href="${dayLink(site, d)}" style="color:#0e7490">${esc(dayLabel(d.date))} at ${esc(shortName(site))}</a>: was ${esc(was)}, now ${esc(d.level)}${d.window ? ` (${esc(d.window.reasons.join("; "))})` : ""}</li>`).join("")}</ul>` : "";
  return `<div style="font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;color:#0f172a;max-width:620px">
    <p style="font-size:15px">${intro}</p>
    ${blocks}${down}${outlook || ""}
    <p style="margin-top:24px;font-size:12px;color:#64748b">Times are entry times in Florida time. Ratings use model forecasts for wind, seas and ocean current plus NWS alerts, and can change. Check conditions on site and dive within your training.<br>
    <a href="${SITE_URL}/?alerts" style="color:#64748b">Change or turn off these emails</a></p>
  </div>`;
}

function emailText({ introText, sections, downgrades }) {
  const lines = [introText, ""];
  for (const { site, days } of sections) {
    lines.push(site.name);
    for (const d of days) lines.push(`  ${dayLabel(d.date)} ${d.level}: ${windowSummary(d, site)}  ${dayLink(site, d)}`);
    lines.push("");
  }
  if (downgrades.length) {
    lines.push("No longer looking good:");
    for (const { site, d, was } of downgrades) lines.push(`  ${dayLabel(d.date)} at ${shortName(site)}: was ${was}, now ${d.level}`);
    lines.push("");
  }
  lines.push(`Change or turn off these emails: ${SITE_URL}/?alerts`);
  return lines.join("\n");
}


/**
 * Runs one night's check.
 *   supabaseUrl, dbKey: project URL and a secret (service role) key, used only for the forecast_alerts table
 *   send({ to, subject, text, html }): sends one email
 *   dry: draft emails into the log, change nothing; force: ignore the midnight and once-a-night guards
 *   onlyEmail: only this diver
 * Returns { lines, sent, failed }.
 */
export async function runAlerts({ supabaseUrl, dbKey, send, siteUrl, dry = false, force = false, onlyEmail = "", now = new Date() }) {
  if (siteUrl) SITE_URL = siteUrl.replace(/\/$/, "");
  const lines = [];
  const log = s => { lines.push(s); console.log(s); };
  const today = localDate(now);
  const floridaHour = +new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", hour: "numeric", hourCycle: "h23" }).format(now);
  const db = async (path, opts = {}) => {
    const headers = { apikey: dbKey, "Content-Type": "application/json", ...(opts.headers || {}) };
    if (dbKey.startsWith("eyJ")) headers.Authorization = `Bearer ${dbKey}`; // legacy JWT service_role key
    const res = await fetch(`${supabaseUrl}/rest/v1/${path}`, { ...opts, headers });
    if (!res.ok) throw new Error(`Supabase ${res.status}: ${await res.text()}`);
    return res.status === 204 ? null : res.json();
  };

  // The schedule fires at 04:05 and 05:05 UTC so one run lands just after midnight in both EST and EDT.
  if (!force && floridaHour > 4) { log(`It's ${floridaHour}:00 in Florida, not just after midnight. Nothing to do.`); return { lines, sent: 0, failed: 0 }; }

  let rows = await db("forecast_alerts?enabled=eq.true&select=*");
  if (onlyEmail) rows = rows.filter(r => r.email.toLowerCase() === onlyEmail.toLowerCase());
  if (!force) rows = rows.filter(r => r.last_run_on !== today);
  log(`${rows.length} diver(s) to check for ${today}${dry ? " (dry run)" : ""}`);
  if (!rows.length) return { lines, sent: 0, failed: 0 };

  // Saved dive plans being watched. A diver only gets alerts for their own plans and plans shared with them.
  const planIds = [...new Set(rows.flatMap(r => r.plan_ids || []))];
  const plans = new Map();
  let shares = [];
  if (planIds.length) {
    const list = `(${planIds.join(",")})`; // uuids, checked by the column type
    for (const pl of await db(`dive_plans?id=in.${list}&select=id,user_id,name,site`)) plans.set(pl.id, pl);
    shares = await db(`plan_shares?plan_id=in.${list}&select=plan_id,shared_with`);
  }
  const canSee = (row, pl) => pl.user_id === row.user_id || shares.some(x => x.plan_id === pl.id && x.shared_with === row.user_id);
  // A plan is forecast at its own entry point, with the tide station and inlet rule of the beach it started from.
  const planTarget = pl => {
    const lat = +pl.site.lat, lon = +pl.site.lon;
    const base = SITES.find(x => x.id === pl.site.id) || customSite(lat, lon);
    return { ...base, id: `plan:${pl.id}`, planId: pl.id, name: `${pl.name} (dive plan)`, lat, lon };
  };
  const targetsFor = row => [
    ...(row.sites || []).map(id => SITES.find(x => x.id === id)).filter(Boolean),
    ...(row.plan_ids || []).map(id => plans.get(id))
      .filter(pl => pl && Number.isFinite(+pl.site?.lat) && Number.isFinite(+pl.site?.lon) && canSee(row, pl)).map(planTarget)
  ];

  // One forecast download per spot, shared by everyone watching it.
  const wkey = t => `${t.lat.toFixed(3)},${t.lon.toFixed(3)},${t.tideStation || ""}`;
  const weeks = new Map();
  const spots = new Map();
  for (const row of rows) for (const t of targetsFor(row)) if (!spots.has(wkey(t))) spots.set(wkey(t), t);
  await Promise.all([...spots].map(async ([k, t]) => {
    try { weeks.set(k, await loadWeek(t, { headers: UA })); }
    catch (err) { log(`Forecast failed for ${t.name}: ${err.message}`); }
  }));

  let sent = 0, failed = 0;
  for (const row of rows) {
    try {
      const prefs = { minLevel: row.min_level, earliest: row.earliest_hour, latest: row.latest_hour, minHours: row.min_hours, days: row.dive_days };
      const notified = { ...(row.notified || {}) };
      const perSite = targetsFor(row).filter(t => weeks.has(wkey(t)))
        .map(site => ({ site, days: diveWindows(weeks.get(wkey(site)), site, prefs) }));
      if (!perSite.length) { log(`${row.email}: no forecast for their sites or plans, skipped`); continue; }

      const good = perSite.map(({ site, days }) => ({ site, days: days.filter(d => d.ok && d.allowedDay) })).filter(x => x.days.length);
      // New = not emailed before for that site and day, or it got better (Fair -> Good).
      const isNew = (site, d) => { const was = notified[`${site.id}|${d.date}`]; return !was || was === "dropped" || LEVELS.indexOf(d.level) < LEVELS.indexOf(was); };
      const fresh = good.map(({ site, days }) => ({ site, days: days.filter(d => isNew(site, d)) })).filter(x => x.days.length);
      // Days we said were good that have since dropped below their bar.
      const downgrades = [];
      for (const { site, days } of perSite) for (const d of days) {
        const was = notified[`${site.id}|${d.date}`];
        if (was && was !== "dropped" && d.allowedDay && !d.ok && d.score >= 0) downgrades.push({ site, d, was });
      }

      const weeklyDue = row.weekly && weekday(today) === row.weekly_day;
      const dailyList = row.daily ? (row.only_new ? fresh : good) : [];
      let mail = null;
      const count = arr => arr.reduce((n, x) => n + x.days.length, 0);
      if (weeklyDue) {
        const n = count(good);
        const outlookAll = `<h3 style="margin:22px 0 4px;font-size:15px">All 7 days</h3>` + perSite.map(({ site, days }) =>
          `<p style="margin:8px 0 2px;font-weight:600;font-size:14px">${esc(shortName(site))}</p><table style="border-collapse:collapse;font-size:13px">${days.map(d => windowRow(site, d)).join("")}</table>`).join("");
        const intro = n ? `<strong>${n} dive window${n > 1 ? "s" : ""}</strong> in the next 7 days on your dive days:` : "No dive windows that meet your settings in the next 7 days. Here's the week anyway:";
        mail = {
          subject: n ? `Dive outlook: ${n} good window${n > 1 ? "s" : ""} this week` : "Dive outlook: no good windows this week",
          html: emailHTML({ intro, sections: good, downgrades, outlook: outlookAll }),
          text: emailText({ introText: intro.replace(/<[^>]+>/g, ""), sections: n ? good : perSite, downgrades })
        };
      } else if (count(dailyList) || (row.daily && downgrades.length)) {
        const first = dailyList[0];
        const firstDay = first && first.days.slice().sort((a, b) => a.date.localeCompare(b.date))[0];
        const more = count(dailyList) - 1;
        const subject = firstDay
          ? `${firstDay.level} dive window: ${dayLabel(firstDay.date)}, ${shortName(first.site)} ${hourLabel(firstDay.window.start)}${more > 0 ? ` (+${more} more)` : ""}`
          : `Dive update: ${dayLabel(downgrades[0].d.date)} at ${shortName(downgrades[0].site)} no longer looks good`;
        const intro = count(dailyList)
          ? `${row.only_new ? "New dive window" : "Dive window"}${count(dailyList) > 1 ? "s" : ""} in the next 7 days:`
          : "A day you were told about no longer looks good:";
        mail = { subject, html: emailHTML({ intro, sections: dailyList, downgrades }), text: emailText({ introText: intro, sections: dailyList, downgrades }) };
      }

      if (mail) {
        if (dry) log(`\n--- To: ${row.email}\nSubject: ${mail.subject}\n${mail.text}\n`);
        else { await send({ to: row.email, ...mail }); log(`${row.email}: sent "${mail.subject}"`); }
        sent++;
      } else log(`${row.email}: nothing new`);

      // Remember what they've been told (only when we actually emailed them about it).
      if (mail) {
        for (const { site, days } of (weeklyDue ? good : dailyList)) for (const d of days) notified[`${site.id}|${d.date}`] = d.level;
        for (const { site, d } of downgrades) notified[`${site.id}|${d.date}`] = "dropped";
      }
      for (const k of Object.keys(notified)) if (k.split("|")[1] < today) delete notified[k];
      if (!dry) await db(`forecast_alerts?user_id=eq.${row.user_id}`, {
        method: "PATCH", headers: { Prefer: "return=minimal" }, body: JSON.stringify({ notified, last_run_on: today })
      });
    } catch (err) {
      failed++;
      log(`${row.email}: ${err.message}`);
    }
  }
  log(`Done: ${sent} email(s)${dry ? " drafted" : " sent"}, ${failed} failed.`);
  return { lines, sent, failed };
}
