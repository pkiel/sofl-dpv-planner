// Dates and clock times in Florida, whatever time zone this machine is in.
// Dates are "YYYY-MM-DD" and local times "YYYY-MM-DDTHH:MM", the form NOAA and Open-Meteo use.
export const TIME_ZONE = "America/New_York";

const clock = new Intl.DateTimeFormat("sv-SE", {
  timeZone: TIME_ZONE,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23"
});
const toLocal = date => clock.format(date).replace(" ", "T");
const noonUtc = date => new Date(`${date}T12:00:00Z`);
const pad = n => String(n).padStart(2, "0");

export const floridaDate = (now = new Date()) => toLocal(now).slice(0, 10);
export const floridaHour = (now = new Date()) => +toLocal(now).slice(11, 13);

/** Absolute time (ms) of a Florida local time. */
export function floridaMs(local) {
  const asUtc = Date.parse(`${local}:00Z`);
  const offsets = [5, 4].map(hours => asUtc + hours * 3600e3); // EST, then EDT
  return offsets.find(ms => toLocal(new Date(ms)) === local.slice(0, 16)) ?? offsets[0];
}

export function addDays(date, days) {
  const d = noonUtc(date);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** 0 = Sunday */
export const weekday = date => noonUtc(date).getUTCDay();

/** "Sat, Dec 20" */
export const dayLabel = date =>
  noonUtc(date).toLocaleDateString("en-US", { timeZone: "UTC", weekday: "short", month: "short", day: "numeric" });

/** Hour of the day as a number: "2026-12-20T13:30" -> 13.5 */
export function hourOf(local) {
  const [h, m] = local.split("T")[1].split(":").map(Number);
  return h + m / 60;
}

/** 9 -> "9 AM", 13.5 -> "1:30 PM" */
export function hourLabel(hour) {
  const h = Math.floor(hour);
  const minutes = Math.round((hour - h) * 60);
  return `${((h + 11) % 12) + 1}${minutes ? `:${pad(minutes)}` : ""} ${h >= 12 ? "PM" : "AM"}`;
}

/** 9.5 -> "09:00", for time inputs and links */
export const clockHour = hour => `${pad(Math.floor(hour))}:00`;
