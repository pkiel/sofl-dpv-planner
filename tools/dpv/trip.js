// The dive being planned: where it starts and its stops. trip-actions.js changes it; everything else reads it.
import { pointKey } from "../../shared/lib/geo.js";

export const trip = {
  site: null, // beach or custom spot the forecast, tides and buoy come from
  start: "beach", // "beach" entry or "boat" drop
  points: [], // [lat, lon] of the entry, then each stop
  names: {}, // point key -> name
  details: {}, // point key -> { depth, habitat, published }
  bottomTypes: [], // habitats the route crosses
  parking: {
    selected: null, // point key of the chosen lot
    custom: [] // spots kept with this plan because they couldn't be shared with the crew
  },
  savedAs: null // the saved plan being edited, if any
};

export const isBoatDrop = () => trip.start === "boat";
export const hasRoute = () => trip.points.length > 1;
export const isStop = p => trip.points.some(q => pointKey(q) === pointKey(p));
export const nameOf = p => p && trip.names[pointKey(p)];
export const detailsOf = p => trip.details[pointKey(p)] || {};
export const startLabel = () => nameOf(trip.points[0]) || (isBoatDrop() ? "Boat drop" : trip.site?.name || "Entry");
export const stopLabel = i => (i === 0 ? startLabel() : nameOf(trip.points[i]) || `Stop ${i}`);
/** What a stop's pin shows: E or B for the start, then 1, 2, 3... */
export const pinLabel = i => (i > 0 ? i : isBoatDrop() ? "B" : "E");
