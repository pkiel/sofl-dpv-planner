// A tiny publish/subscribe channel, so a change to the trip doesn't need to know which panels show it.
// Events:
//   "site"      the entry site changed
//   "site-name" a custom entry got a better name
//   "route"     stops, their names, the start or the way back changed
//   "inputs"    date, time, speed or gear numbers changed
//   "details"   depths and bottom types along the route arrived
//   "forecast-loading", "forecast"   a site's forecast was asked for, arrived
//   "alert-prefs"  what counts as a good dive window changed
//   "places"    wrecks, reefs or corals finished loading
const listeners = new Map();

/** Runs handler when any of the named events fires, in the order handlers were added. */
export function on(names, handler) {
  for (const name of names.split(" ")) {
    if (!listeners.has(name)) listeners.set(name, []);
    listeners.get(name).push(handler);
  }
}

export const emit = name => listeners.get(name)?.forEach(handler => handler());
