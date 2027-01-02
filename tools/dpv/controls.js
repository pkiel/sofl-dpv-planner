// The inputs that sit outside any one panel: entry date and time, scoot speed and the way back.
import { $ } from "../../shared/lib/dom.js";
import { emit } from "../../shared/lib/events.js";
import { addDays, floridaDate } from "../../shared/lib/time.js";

const FORECAST_DAYS_AHEAD = 7;
const DEFAULT_SPEED = 100; // ft/min
const el = { date: $("#dive-date"), time: $("#dive-time"), speed: $("#route-speed"), returnMode: $("#return-mode") };

export const controls = {
  get date() {
    return el.date.value;
  },
  /** Past dates become today. */
  set date(date) {
    if (/^\d{4}-\d{2}-\d{2}$/.test(date)) el.date.value = date > el.date.min ? date : el.date.min;
  },
  get time() {
    return el.time.value;
  },
  set time(time) {
    if (/^\d{2}:\d{2}$/.test(time)) el.time.value = time;
  },
  get speedFtMin() {
    return parseFloat(el.speed.value) || DEFAULT_SPEED;
  },
  set speedFtMin(speed) {
    el.speed.value = speed || DEFAULT_SPEED;
  },
  /** "retrace", "direct" or "none" */
  get returnMode() {
    return el.returnMode.value;
  },
  set returnMode(mode) {
    el.returnMode.value = mode;
  }
};

export function initControls() {
  const today = floridaDate();
  Object.assign(el.date, { min: today, max: addDays(today, FORECAST_DAYS_AHEAD), value: today });
  el.date.onchange = el.time.onchange = el.speed.oninput = () => emit("inputs");
  el.returnMode.onchange = () => emit("route");
}
