// Wrecks, artificial reefs and corals known to the planner, loaded once.
import { emit } from "./lib/events.js";
import { clusterCorals, loadCorals, loadReefs } from "./services/gis.js";

export const places = {
  reefs: [], // wrecks and artificial reefs
  corals: { monitoring: [], acropora: [], treatments: [] },
  coralSpots: [] // corals grouped into one pin per spot
};

let loading;
/** Resolves once everything has loaded; feeds that fail leave their list empty. */
export function loadPlaces() {
  loading ??= Promise.all([
    loadReefs().then(reefs => {
      places.reefs = reefs;
      emit("places");
    }),
    loadCorals().then(corals => {
      places.corals = corals;
      places.coralSpots = clusterCorals(corals);
      emit("places");
    })
  ]);
  return loading;
}

export const placeKind = place => (place.wreck ? "Wreck" : "Artificial reef");
