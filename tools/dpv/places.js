// Wrecks, reefs and corals known to the planner, loaded once, plus the locations members save.
import { KINDS } from "./core/place-kinds.js";
import { emit } from "../../shared/lib/events.js";
import { clusterCorals, loadCorals, loadReefs } from "./services/gis.js";
import { deleteSavedPlace, listSavedPlaces, saveSavedPlace } from "../../shared/services/store.js";

export const places = {
  reefs: [], // wrecks, artificial reefs and every saved location
  corals: { monitoring: [], acropora: [], treatments: [] },
  coralSpots: [] // corals grouped into one pin per spot
};

let published = []; // from FWC and NOAA
let saved = []; // by members, each with saved: true

function reefsChanged() {
  places.reefs = [...published, ...saved];
  emit("places");
}

let loading;
/** Resolves once everything has loaded; feeds that fail leave their list empty. */
export function loadPlaces() {
  loading ??= Promise.all([
    loadReefs().then(reefs => {
      published = reefs;
      reefsChanged();
    }),
    listSavedPlaces().then(
      rows => {
        saved = rows;
        reefsChanged();
      },
      err => console.warn("Saved locations not loaded", err)
    ),
    loadCorals().then(corals => {
      places.corals = corals;
      places.coralSpots = clusterCorals(corals);
      emit("places");
    })
  ]);
  return loading;
}

/** Saves a location for every member, or changes one of yours when it has an id. Returns it. */
export async function savePlace(place) {
  const row = await saveSavedPlace(place);
  saved = [...saved.filter(s => s.id !== row.id), row];
  reefsChanged();
  return row;
}

export async function removePlace(place) {
  await deleteSavedPlace(place.id);
  saved = saved.filter(s => s.id !== place.id);
  reefsChanged();
}

export const placeKind = place => KINDS[place.kind].label;
