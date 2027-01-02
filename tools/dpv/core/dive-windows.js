// 7-day dive windows: when the weather lets you do the dive.
// Pure functions, shared by the Conditions tab and the nightly email job (tools/dpv/alerts).
import { rateConditions, LEVELS } from "./conditions.js";
import { floridaMs, hourLabel, hourOf, weekday } from "../../../shared/lib/time.js";

export const DEFAULT_PREFS = {
  minLevel: "Good", // "Good" or "Fair": the worst call you'd still dive in
  earliest: 7, // first entry hour you'd consider (local, 24 h)
  latest: 16, // last entry hour you'd consider
  minHours: 2, // a window has to stay at that level this many hours in a row
  days: [0, 1, 2, 3, 4, 5, 6] // days of the week you can dive, 0 = Sunday
};

/** First and last entry hour on a day: 30 min after sunrise or later, and out before sunset. */
function entryHours(daylight, { earliest, latest }) {
  const first = daylight ? Math.ceil(hourOf(daylight.sunrise) + 0.5) : 7;
  const last = daylight ? Math.floor(hourOf(daylight.sunset) - 1.5) : 16;
  return [Math.max(earliest, first), Math.min(latest, last)];
}

/** Back-to-back hours rated maxScore or better, in runs of at least minHours. */
function runsWithin(hours, maxScore, minHours) {
  const runs = [];
  for (const h of hours) {
    if (h.rating.score < 0 || h.rating.score > maxScore) continue;
    const run = runs.at(-1);
    if (run && h.hour - run.at(-1).hour <= 1.01) run.push(h);
    else runs.push([h]);
  }
  return runs.filter(run => run.length >= Math.max(1, minHours));
}

/** The best run of hours and its score. Falls back to the least bad hour, so the day still explains itself. */
function bestWindow(hours, highs, minHours) {
  const hasHighTide = run => highs.some(t => t.hour >= run[0].hour - 0.5 && t.hour <= run.at(-1).hour + 0.5);
  for (const score of [0, 1]) {
    // Longest run wins; ties go to the one with a high tide in it (better visibility on our reefs).
    const [best] = runsWithin(hours, score, minHours).sort(
      (a, b) => b.length - a.length || hasHighTide(b) - hasHighTide(a) || a[0].hour - b[0].hour
    );
    if (best) return { score, run: best };
  }
  const [leastBad] = [...hours].sort((a, b) => a.rating.score - b.rating.score);
  return { score: 2, run: leastBad && [leastBad] };
}

function summarizeRun(run) {
  const max = key => {
    const values = run.map(h => h[key]).filter(v => v != null);
    return values.length ? Math.max(...values) : null;
  };
  const worst = run.reduce((a, b) => (b.rating.score > a.rating.score ? b : a));
  return {
    start: run[0].hour, // first and last entry hour
    end: run.at(-1).hour,
    reasons: worst.rating.reasons,
    maxWindKn: max("windKn"),
    maxWaveFt: max("waveFt"),
    maxCurrentKn: max("currentKn")
  };
}

/**
 * Rates every daylight entry hour and finds each day's best dive window.
 *   forecast    { hours, daylight, tides, alerts } from loadForecast()
 *   site.inlet  only hours within 90 minutes of a daylight high tide count (dive the high slack)
 * Returns [{ date, level, score, ok, allowedDay, highs, window }]; window is null when no hour qualifies.
 */
export function diveWindows({ hours, daylight, tides = [], alerts = [] }, site = {}, prefs = {}) {
  const p = { ...DEFAULT_PREFS, ...prefs };
  const okScore = p.minLevel === "Fair" ? 1 : 0;

  const rate = h => {
    const ms = floridaMs(h.time);
    return rateConditions({ ...h, alerts: alerts.filter(a => ms >= a.from && ms <= a.to) });
  };

  const dates = [...new Set(hours.map(h => h.time.slice(0, 10)))];
  return dates.map(date => {
    const [first, last] = entryHours(daylight[date], p);
    const highs = tides
      .filter(t => t.type === "High" && t.time.startsWith(date))
      .map(t => ({ hour: hourOf(t.time), height: t.height }));
    const rated = hours
      .filter(h => h.time.startsWith(date))
      .map(h => ({ ...h, hour: hourOf(h.time) }))
      .filter(h => h.hour >= first && h.hour <= last)
      .filter(h => !site.inlet || highs.some(t => Math.abs(t.hour - h.hour) <= 1.5))
      .map(h => ({ ...h, rating: rate(h) }));

    const { score, run } = bestWindow(rated, highs, p.minHours);
    return {
      date,
      level: run ? LEVELS[score] : "Unknown",
      score: run ? score : -1,
      ok: !!run && score <= okScore,
      allowedDay: p.days.includes(weekday(date)),
      highs,
      window: run ? summarizeRun(run) : null
    };
  });
}

/** "Enter 8 AM – 11 AM · wind ≤ 9 kn · seas ≤ 1.6 ft · current ≤ 0.4 kn · high tide 9:42 AM" */
export function windowSummary({ window: w, highs }, site = {}) {
  if (!w)
    return site.inlet ? "No high slack in daylight inside your time range" : "No daylight hours in your time range";
  const upTo = (value, decimals = 0) => (value == null ? "–" : value.toFixed(decimals));
  const tide = highs.find(t => t.hour >= w.start - 1 && t.hour <= w.end + 1);
  return [
    w.end > w.start ? `Enter ${hourLabel(w.start)} – ${hourLabel(w.end)}` : `Enter around ${hourLabel(w.start)}`,
    `wind ≤ ${upTo(w.maxWindKn)} kn`,
    `seas ≤ ${upTo(w.maxWaveFt, 1)} ft`,
    `current ≤ ${upTo(w.maxCurrentKn, 1)} kn`,
    tide && `high tide ${hourLabel(tide.hour)}`
  ]
    .filter(Boolean)
    .join(" · ");
}
