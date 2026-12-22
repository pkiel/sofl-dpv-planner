import assert from "node:assert/strict";
import { test } from "node:test";
import { checkDiver } from "../scripts/alerts/core.js";
import { rateConditions } from "../js/core/conditions.js";
import { diveWindows, windowSummary } from "../js/core/dive-windows.js";
import { floridaDate, floridaMs, hourLabel } from "../js/lib/time.js";

const DATE = "2026-12-26"; // a Saturday
const CALM = { windKn: 5, gustKn: 8, windDir: 270, waveFt: 1, currentKn: 0.3 };
const forecast = changeHour => ({
  hours: Array.from({ length: 24 }, (_, h) => ({
    time: `${DATE}T${String(h).padStart(2, "0")}:00`,
    ...CALM,
    ...changeHour?.(h)
  })),
  daylight: { [DATE]: { sunrise: `${DATE}T07:05`, sunset: `${DATE}T17:35` } },
  tides: [{ time: `${DATE}T09:30`, height: 2.8, type: "High" }],
  alerts: []
});

test("ratings follow the worst condition", () => {
  assert.equal(rateConditions(CALM).level, "Good");
  assert.equal(rateConditions({ ...CALM, waveFt: 2.5 }).level, "Fair");
  assert.equal(rateConditions({ ...CALM, waveFt: 2.5, currentKn: 1.5 }).level, "Poor");
  assert.equal(rateConditions({ ...CALM, windKn: 12 }).level, "Good");
  assert.equal(rateConditions({ ...CALM, windKn: 12, windDir: 90 }).level, "Fair");
  assert.equal(rateConditions({ ...CALM, alerts: [{ event: "Gale Warning" }] }).level, "Poor");
  assert.equal(rateConditions({}).level, "Unknown");
});

test("the best window is the longest good run in daylight", () => {
  const [day] = diveWindows(forecast(h => (h === 10 ? { waveFt: 5 } : {})));
  assert.deepEqual([day.level, day.window.start, day.window.end], ["Good", 11, 16]);
});

test("inlet sites only count hours around high tide", () => {
  const [day] = diveWindows(forecast(), { inlet: true });
  assert.deepEqual([day.window.start, day.window.end], [8, 11]);
  assert.match(windowSummary(day), /^Enter 8 AM – 11 AM .* high tide 9:30 AM$/);
});

test("Florida time ignores the machine's time zone and handles daylight saving", () => {
  assert.equal(floridaDate(new Date("2026-12-22T04:30Z")), "2026-12-21");
  assert.equal(floridaMs("2026-12-22T09:00"), Date.parse("2026-12-22T14:00Z"));
  assert.equal(floridaMs("2026-07-04T09:00"), Date.parse("2026-07-04T13:00Z"));
  assert.equal(hourLabel(13.5), "1:30 PM");
});

test("alert emails go out once per day and spot, then again if it falls apart", () => {
  const spot = { id: "breakers", name: "Breakers Reef" };
  const diver = { daily: true, only_new: true, weekly: false };
  const context = { today: "2026-12-22", siteUrl: "https://example.com" };
  const good = [{ spot, days: diveWindows(forecast()) }];
  const bad = [{ spot, days: diveWindows(forecast(() => ({ waveFt: 6 }))) }];

  const first = checkDiver(diver, good, context);
  assert.equal(first.mail.subject, "Good dive window: Sat, Dec 26, Breakers Reef 8 AM");
  const second = checkDiver({ ...diver, notified: first.notified }, good, context);
  assert.equal(second.mail, null);
  const third = checkDiver({ ...diver, notified: first.notified }, bad, context);
  assert.match(third.mail.subject, /no longer looks good/);
  assert.equal(checkDiver({ ...diver, notified: third.notified }, bad, context).mail, null);
});
