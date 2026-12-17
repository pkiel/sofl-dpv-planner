// Nightly dive-window emails. Run by .github/workflows/dive-alerts.yml just after midnight Florida time.
//
// Reads each diver's settings from the forecast_alerts table (supabase/schema.sql section 11),
// rates the next 7 days at their sites with the same rules as the planner (js/forecast.js),
// and emails:
//   - nightly: when a dive window opens up (only new days, unless they turned that off),
//              plus a heads-up when a day they were told about no longer looks good;
//   - weekly:  a 7-day outlook on the day of the week they picked.
//
// Environment (GitHub repo secrets / variables):
//   SUPABASE_SERVICE_ROLE_KEY  secret key from Supabase -> Project Settings -> API Keys (never put it in the site code)
//   SMTP_USER, SMTP_PASS       mail account and app password (Gmail: a 16-character app password)
//   SMTP_HOST, SMTP_PORT       optional, default smtp.gmail.com and 465
//   MAIL_FROM                  optional, default "Dive Planner <SMTP_USER>"
//   SUPABASE_URL               optional, defaults to the one in js/config.js
//   SITE_URL                   optional, default https://dive.patrickmkiel.com
//   DRY_RUN=1                  print the emails instead of sending, change nothing in the database
//   FORCE=1                    run even if it isn't just after midnight or this night already ran
//   ONLY_EMAIL=a@b.com         only process that diver (handy for a test)
import nodemailer from "nodemailer";
import { SUPABASE_URL } from "../../js/config.js";
import { SITES } from "../../js/sites.js";
import { loadWeek, diveWindows, windowSummary, dayLabel, hourLabel, localDate, weekday, LEVELS } from "../../js/forecast.js";

const env = process.env;
const DRY = !!env.DRY_RUN && env.DRY_RUN !== "0" && env.DRY_RUN !== "false";
const FORCE = !!env.FORCE && env.FORCE !== "0" && env.FORCE !== "false";
const SITE_URL = (env.SITE_URL || "https://dive.patrickmkiel.com").replace(/\/$/, "");
const KEY = env.SUPABASE_SERVICE_ROLE_KEY;
const UA = { "User-Agent": "dive-forecast-alerts" }; // NWS asks scripts to identify themselves

const today = localDate();
const floridaHour = +new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", hour: "numeric", hourCycle: "h23" }).format(new Date());

// ---------- Supabase (REST, service role) ----------
function dbHeaders(extra = {}) {
  const h = { apikey: KEY, "Content-Type": "application/json", ...extra };
  if (KEY.startsWith("eyJ")) h.Authorization = `Bearer ${KEY}`; // legacy JWT service_role key
  return h;
}
async function db(path, opts = {}) {
  const res = await fetch(`${env.SUPABASE_URL || SUPABASE_URL}/rest/v1/${path}`, { ...opts, headers: dbHeaders(opts.headers) });
  if (!res.ok) throw new Error(`Supabase ${res.status}: ${await res.text()}`);
  return res.status === 204 ? null : res.json();
}

// ---------- Email ----------
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const COLOR = { Good: "#16a34a", Fair: "#d97706", Poor: "#dc2626", Unknown: "#64748b" };
const shortName = s => s.name.replace(/ \(.*\)$/, "");
const hhmm = h => `${String(Math.floor(h)).padStart(2, "0")}:00`;
const dayLink = (site, d) => `${SITE_URL}/?site=${encodeURIComponent(site.id)}&date=${d.date}${d.window ? `&time=${hhmm(d.window.start)}` : ""}`;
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

// ---------- Main ----------
async function main() {
  if (!KEY) throw new Error("SUPABASE_SERVICE_ROLE_KEY is not set");
  if (!DRY && (!env.SMTP_USER || !env.SMTP_PASS)) throw new Error("SMTP_USER and SMTP_PASS are not set (or use DRY_RUN=1)");
  // GitHub runs the schedule twice (04:xx and 05:xx UTC) so one of them lands just after midnight in both EST and EDT.
  if (!FORCE && floridaHour > 4) { console.log(`It's ${floridaHour}:00 in Florida, not just after midnight. Nothing to do.`); return; }

  let rows = await db("forecast_alerts?enabled=eq.true&select=*");
  if (env.ONLY_EMAIL) rows = rows.filter(r => r.email.toLowerCase() === env.ONLY_EMAIL.toLowerCase());
  if (!FORCE) rows = rows.filter(r => r.last_run_on !== today);
  console.log(`${rows.length} diver(s) to check for ${today}${DRY ? " (dry run)" : ""}`);
  if (!rows.length) return;

  // One forecast download per site, shared by everyone watching it.
  const weeks = new Map();
  const siteIds = [...new Set(rows.flatMap(r => r.sites))].filter(id => SITES.some(s => s.id === id));
  await Promise.all(siteIds.map(async id => {
    const site = SITES.find(s => s.id === id);
    try { weeks.set(id, await loadWeek(site, { headers: UA })); }
    catch (err) { console.error(`Forecast failed for ${site.name}: ${err.message}`); }
  }));

  const mailer = DRY ? null : nodemailer.createTransport({
    host: env.SMTP_HOST || "smtp.gmail.com", port: +(env.SMTP_PORT || 465), secure: +(env.SMTP_PORT || 465) === 465,
    auth: { user: env.SMTP_USER, pass: env.SMTP_PASS }
  });
  const from = env.MAIL_FROM || `Dive Planner <${env.SMTP_USER}>`;
  let sent = 0, failed = 0;

  for (const row of rows) {
    try {
      const prefs = { minLevel: row.min_level, earliest: row.earliest_hour, latest: row.latest_hour, minHours: row.min_hours, days: row.dive_days };
      const notified = { ...(row.notified || {}) };
      const perSite = row.sites.map(id => SITES.find(s => s.id === id)).filter(s => s && weeks.has(s.id))
        .map(site => ({ site, days: diveWindows(weeks.get(site.id), site, prefs) }));
      if (!perSite.length) { console.log(`${row.email}: no forecast for their sites, skipped`); continue; }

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
        if (DRY) console.log(`\n--- To: ${row.email}\nSubject: ${mail.subject}\n${mail.text}\n`);
        else { await mailer.sendMail({ from, to: row.email, subject: mail.subject, text: mail.text, html: mail.html }); console.log(`${row.email}: sent "${mail.subject}"`); }
        sent++;
      } else console.log(`${row.email}: nothing new`);

      // Remember what they've been told (only when we actually emailed them about it).
      if (mail) {
        for (const { site, days } of (weeklyDue ? good : dailyList)) for (const d of days) notified[`${site.id}|${d.date}`] = d.level;
        for (const { site, d } of downgrades) notified[`${site.id}|${d.date}`] = "dropped";
      }
      for (const k of Object.keys(notified)) if (k.split("|")[1] < today) delete notified[k];
      if (!DRY) await db(`forecast_alerts?user_id=eq.${row.user_id}`, {
        method: "PATCH", headers: { Prefer: "return=minimal" }, body: JSON.stringify({ notified, last_run_on: today })
      });
    } catch (err) {
      failed++;
      console.error(`${row.email}: ${err.message}`);
    }
  }
  console.log(`Done: ${sent} email(s)${DRY ? " drafted" : " sent"}, ${failed} failed.`);
  if (failed) process.exitCode = 1;
}

main().catch(err => { console.error(err.message); process.exit(1); });
