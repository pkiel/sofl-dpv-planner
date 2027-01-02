// Good / Fair / Poor rules and tide interpolation. Pure functions, shared with the nightly email job.
export const LEVELS = ["Good", "Fair", "Poor"];
const FAIR = 1;
const POOR = 2;

const SEVERE_ALERT = /gale|storm|hurricane|tropical|hazardous seas/i;
const MINOR_ALERT = /small craft|rip current|high surf|marine|coastal/i;

/** Go / marginal / no-go call for an east-facing South Florida beach. */
export function rateConditions({ windKn, gustKn, windDir, waveFt, currentKn, alerts }) {
  if (windKn == null && waveFt == null && currentKn == null && !alerts?.length) {
    return { level: "Unknown", score: -1, reasons: ["No forecast data loaded yet"] };
  }
  const reasons = [];
  let score = 0;
  const flag = (severity, reason) => {
    score = Math.max(score, severity);
    reasons.push(reason);
  };

  if (waveFt >= 4) flag(POOR, `Seas ${waveFt.toFixed(1)} ft make shore entries rough`);
  else if (waveFt >= 2.5) flag(FAIR, `Seas ${waveFt.toFixed(1)} ft, expect surge and a sporty entry`);

  const onshore = windDir != null && windDir >= 30 && windDir <= 150; // from the NE through SE
  const [fairWind, poorWind] = onshore ? [12, 18] : [15, 22];
  if (windKn >= fairWind)
    flag(windKn >= poorWind ? POOR : FAIR, `Wind ${windKn.toFixed(0)} kn${onshore ? " onshore" : ""}`);
  if (gustKn >= 25) flag(FAIR, `Gusts to ${gustKn.toFixed(0)} kn`);

  if (currentKn >= 1.5) flag(POOR, `Current ${currentKn.toFixed(1)} kn is near or above a scooter's margin`);
  else if (currentKn >= 0.8) flag(FAIR, `Current ${currentKn.toFixed(1)} kn, plan your heading into it`);

  for (const { event } of alerts || []) {
    if (SEVERE_ALERT.test(event)) flag(POOR, `${event} in effect`);
    else if (MINOR_ALERT.test(event)) flag(FAIR, `${event} in effect`);
  }
  if (!reasons.length) reasons.push("Calm seas, light wind and mild current");
  return { level: LEVELS[score], score, reasons };
}

/** Tide height at a local time ("2026-12-20T09:00"), by cosine interpolation between highs and lows. */
export function tideAt(tides, local) {
  const when = Date.parse(local);
  const i = tides.findIndex((t, k) => k > 0 && when <= Date.parse(t.time) && when >= Date.parse(tides[k - 1].time));
  if (i < 0) return null;
  const [prev, next] = [tides[i - 1], tides[i]];
  const progress = (when - Date.parse(prev.time)) / (Date.parse(next.time) - Date.parse(prev.time));
  const height = prev.height + ((next.height - prev.height) * (1 - Math.cos(Math.PI * progress))) / 2;
  return { height, rising: next.height > prev.height, next };
}
