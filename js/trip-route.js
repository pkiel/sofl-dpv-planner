// The drawn route as numbers: legs, depth and the dive it adds up to.
import { controls } from "./controls.js";
import { buildLegs, routeShape } from "./core/route.js";
import { hourAtEntry } from "./forecast.js";
import { detailsOf, isBoatDrop, trip } from "./trip.js";

/** Speed, way back and forecast current, as buildLegs() and friends take them. */
export function routeOptions() {
  const { currentKn, currentDir } = hourAtEntry();
  return {
    speedFtMin: controls.speedFtMin,
    returnMode: controls.returnMode,
    currentKn: currentKn ?? 0,
    currentDirTo: currentDir ?? null
  };
}

export const routeLegs = () => buildLegs(trip.points, routeOptions());

/** Deepest known depth on the route in feet, or null. */
export function maxDepthFt() {
  const depths = trip.points.map(p => detailsOf(p).depth).filter(d => d != null);
  return depths.length ? Math.max(...depths) : null;
}

/** The drawn route as requirements() takes it, using fallbackDepthFt until depths have loaded. */
export const drawnShape = fallbackDepthFt =>
  routeShape(trip.points, routeLegs(), {
    ...routeOptions(),
    drift: isBoatDrop(),
    depthFt: maxDepthFt() ?? fallbackDepthFt
  });
