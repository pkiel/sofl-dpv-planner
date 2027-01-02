// The dive-window emails, as { subject, html, text }. Pure functions.
import { windowSummary } from "../core/dive-windows.js";
import { plural } from "../../../shared/lib/format.js";
import { clockHour, dayLabel, hourLabel } from "../../../shared/lib/time.js";

const BADGE_COLOR = { Good: "#16a34a", Fair: "#d97706", Poor: "#dc2626", Unknown: "#64748b" };
const HEADING = "margin:18px 0 4px;font-size:15px";

const ENTITIES = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
const esc = text => String(text ?? "").replace(/[&<>"']/g, c => ENTITIES[c]);

const shortName = spot => spot.name.replace(/ \(.*\)$/, "");
const countDays = sections => sections.reduce((sum, { days }) => sum + days.length, 0);

function dayLink(siteUrl, spot, day) {
  const query = new URLSearchParams(spot.planId ? { plan: spot.planId } : { site: spot.id });
  query.set("date", day.date);
  if (day.window) query.set("time", clockHour(day.window.start));
  return `${siteUrl}/?${query}`.replaceAll("%3A", ":");
}

/**
 * New (or all) good days: sections is [{ spot, days }], dropped is [{ spot, day, was }] for days a diver
 * was told about that no longer look good.
 */
export function dailyEmail({ siteUrl, sections, dropped, onlyNew }) {
  const count = countDays(sections);
  if (!count) {
    const [{ spot, day }] = dropped;
    return compose({
      siteUrl,
      sections,
      dropped,
      subject: `Dive update: ${dayLabel(day.date)} at ${shortName(spot)} no longer looks good`,
      intro: "A day you were told about no longer looks good:"
    });
  }
  const { spot, days } = sections[0];
  const first = days.reduce((a, b) => (b.date < a.date ? b : a));
  const more = count > 1 ? ` (+${count - 1} more)` : "";
  return compose({
    siteUrl,
    sections,
    dropped,
    subject: `${first.level} dive window: ${dayLabel(first.date)}, ${shortName(spot)} ${hourLabel(first.window.start)}${more}`,
    intro: `${onlyNew ? "New dive window" : "Dive window"}${count > 1 ? "s" : ""} in the next 7 days:`
  });
}

/** The good days, then every day at every spot in `outlook`. */
export function weeklyEmail({ siteUrl, sections, dropped, outlook }) {
  const count = countDays(sections);
  return compose({
    siteUrl,
    sections,
    dropped,
    outlook,
    subject: count
      ? `Dive outlook: ${plural(count, "good window")} this week`
      : "Dive outlook: no good windows this week",
    highlight: count ? plural(count, "dive window") : "",
    intro: count
      ? " in the next 7 days on your dive days:"
      : "No dive windows that meet your settings in the next 7 days. Here's the week anyway:"
  });
}

const compose = ({ subject, ...content }) => ({ subject, html: asHtml(content), text: asText(content) });

// ---------- HTML ----------
function asHtml({ siteUrl, highlight, intro, sections, dropped, outlook }) {
  const table = (spot, days, size) =>
    `<table style="border-collapse:collapse;font-size:${size}px">${days.map(day => dayRow(siteUrl, spot, day)).join("")}</table>`;
  const goodDays = sections.map(
    ({ spot, days }) => `<h3 style="${HEADING}">${esc(spot.name)}</h3>${table(spot, days, 14)}`
  );
  const everyDay = outlook?.map(
    ({ spot, days }) =>
      `<p style="margin:8px 0 2px;font-weight:600;font-size:14px">${esc(shortName(spot))}</p>${table(spot, days, 13)}`
  );
  return `<div style="font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;color:#0f172a;max-width:620px">
    <p style="font-size:15px">${highlight ? `<strong>${esc(highlight)}</strong>` : ""}${esc(intro)}</p>
    ${goodDays.join("")}
    ${dropped.length ? droppedList(siteUrl, dropped) : ""}
    ${everyDay ? `<h3 style="margin:22px 0 4px;font-size:15px">All 7 days</h3>${everyDay.join("")}` : ""}
    <p style="margin-top:24px;font-size:12px;color:#64748b">Times are entry times in Florida time. Ratings use model forecasts for wind, seas and ocean current plus NWS alerts, and can change. Check conditions on site and dive within your training.<br>
    <a href="${siteUrl}/?alerts" style="color:#64748b">Change or turn off these emails</a></p>
  </div>`;
}

function dayRow(siteUrl, spot, day) {
  const cell = "padding:6px 10px 6px 0;vertical-align:top";
  const badge = `display:inline-block;padding:1px 8px;border-radius:999px;background:${BADGE_COLOR[day.level]};color:#fff;font-size:12px;font-weight:700`;
  const reasons =
    day.score > 0 && day.window ? `<br><span style="color:#64748b">${esc(day.window.reasons.join("; "))}</span>` : "";
  return `<tr>
    <td style="${cell};white-space:nowrap"><a href="${esc(dayLink(siteUrl, spot, day))}" style="color:#0e7490;font-weight:600;text-decoration:none">${esc(dayLabel(day.date))}</a></td>
    <td style="${cell}"><span style="${badge}">${esc(day.level)}</span></td>
    <td style="padding:6px 0;color:#334155;font-size:13px">${esc(windowSummary(day, spot))}${reasons}</td>
  </tr>`;
}

function droppedList(siteUrl, dropped) {
  const item = ({ spot, day, was }) => {
    const reasons = day.window ? ` (${esc(day.window.reasons.join("; "))})` : "";
    return `<li><a href="${esc(dayLink(siteUrl, spot, day))}" style="color:#0e7490">${esc(dayLabel(day.date))} at ${esc(shortName(spot))}</a>: was ${esc(was)}, now ${esc(day.level)}${reasons}</li>`;
  };
  return `<h3 style="${HEADING}">No longer looking good</h3>
    <ul style="margin:0;padding-left:18px;color:#334155;font-size:14px">${dropped.map(item).join("")}</ul>`;
}

// ---------- Plain text ----------
function asText({ siteUrl, highlight = "", intro, sections, dropped, outlook }) {
  const listed = sections.length ? sections : outlook || [];
  const lines = [highlight + intro, ""];
  for (const { spot, days } of listed) {
    lines.push(spot.name);
    for (const day of days) {
      lines.push(`  ${dayLabel(day.date)} ${day.level}: ${windowSummary(day, spot)}  ${dayLink(siteUrl, spot, day)}`);
    }
    lines.push("");
  }
  if (dropped.length) {
    lines.push("No longer looking good:");
    for (const { spot, day, was } of dropped) {
      lines.push(`  ${dayLabel(day.date)} at ${shortName(spot)}: was ${was}, now ${day.level}`);
    }
    lines.push("");
  }
  lines.push(`Change or turn off these emails: ${siteUrl}/?alerts`);
  return lines.join("\n");
}
