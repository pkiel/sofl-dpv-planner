// Dive suggestions without AI: preferences (from the form or free text) are matched against beach
// sites and the wrecks and reefs you can reach from one. An AI chat could produce the same
// preferences object later and reuse suggestDives().
import { distanceFt, latLon, nearest } from "../../../shared/lib/geo.js";

export const INTERESTS = {
  wreck: "Wrecks",
  reef: "Natural reef",
  ledges: "Ledges",
  artificial: "Artificial reef modules",
  coral: "Staghorn / elkhorn coral",
  turtles: "Turtles",
  macro: "Macro critters (inlet)",
  shallow: "Shallow and easy"
};

const KEYWORDS = {
  wreck: /wreck|ship|barge|tug|freighter/i,
  ledges: /ledge|overhang|lobster/i,
  reef: /reef|coral|fish/i,
  coral: /staghorn|elkhorn|acropora|cervicornis|palmata|coral/i,
  turtles: /turtle/i,
  macro: /macro|seahorse|frogfish|octopus|nudibranch|critter|muck|blue heron|bridge/i,
  artificial: /module|reef ?ball|artificial/i,
  shallow: /shallow|easy|beginner|new to|first/i
};
const AREAS = {
  "Miami-Dade": /miami|key biscayne|dade/i,
  Broward: /broward|lauderdale|pompano|hillsboro|deerfield/i,
  "Palm Beach": /palm beach|jupiter|juno|riviera|lake worth|delray|boynton/i
};
const DEPTH_LIMIT_FIRST = /(?:under|less than|max(?:imum)?|no deeper than|<)\s*(\d{2,3})\s*(?:ft|feet|')/i;
const DEPTH_LIMIT_LAST = /(\d{2,3})\s*(?:ft|feet|')\s*(?:max|or less)/i;
const MINUTES = /(\d{2,3})\s*(?:min|minutes)/i;

const firstMatch = (table, text) => Object.keys(table).find(key => table[key].test(text));

/** Free text to { interests, maxDepthFt, maxScootMin, area }; whatever isn't mentioned is undefined. */
export function parseRequest(text) {
  const depth = text.match(DEPTH_LIMIT_FIRST) || text.match(DEPTH_LIMIT_LAST);
  const time = text.match(MINUTES);
  return {
    interests: new Set(Object.keys(KEYWORDS).filter(tag => KEYWORDS[tag].test(text))),
    maxDepthFt: depth ? +depth[1] : undefined,
    maxScootMin: time ? +time[1] : undefined,
    area: firstMatch(AREAS, text)
  };
}

const RATING_SCORE = { Good: 2, Fair: 0.5, Poor: -3 };
const MAX_SUGGESTIONS = 12;

/**
 * Up to 12 dives, best first: { site, target, title, detail, reasons }.
 *   places    wrecks, reefs and saved locations; their kind is one of the INTERESTS
 *   acropora  staghorn and elkhorn sightings
 *   ratings   conditions already known, by site id
 */
export function suggestDives({ sites, places, acropora, prefs, speedFtMin, ratings }) {
  const query = {
    wants: prefs.interests,
    maxDepthFt: prefs.maxDepthFt || 60,
    maxScootMin: prefs.maxScootMin || 40,
    inArea: county => !prefs.area || (county || "").includes(prefs.area),
    ratingScore: site => RATING_SCORE[ratings[site.id]] ?? 0,
    speedFtMin
  };
  return [
    ...sites.map(site => beachDive(site, acropora, query)),
    ...places.map(place => placeDive(place, sites, query))
  ]
    .filter(Boolean)
    .sort((a, b) => b.score - a.score)
    .slice(0, MAX_SUGGESTIONS);
}

function beachDive(site, acropora, { wants, maxDepthFt, maxScootMin, inArea, ratingScore, speedFtMin }) {
  const depth = site.typicalDepthFt;
  if (!inArea(site.county) || depth > maxDepthFt) return null;
  const reachFt = (maxScootMin * speedFtMin) / 2;
  const corals = acropora.filter(a => distanceFt(latLon(site), latLon(a)) <= reachFt).length;
  const matches = site.features.filter(f => wants.has(f));
  if (wants.has("coral") && corals) matches.push("coral");
  if (wants.size && !matches.length) return null;
  return {
    site,
    target: null,
    title: site.name,
    detail:
      `Beach dive, typically ${depth} ft. ${site.notes}` +
      (corals ? ` ${corals} staghorn/elkhorn sightings recorded within scooter range.` : ""),
    reasons: matches.map(m => INTERESTS[m]),
    score: matches.length * 3 + ratingScore(site) + (wants.has("shallow") && depth <= 25 ? 1 : 0)
  };
}

function placeDive(place, sites, { wants, maxDepthFt, maxScootMin, inArea, ratingScore, speedFtMin }) {
  const unknownWreck = !place.depthFt && place.name === "Wreck";
  if (unknownWreck || place.depthFt > maxDepthFt) return null;
  const tag = place.kind;
  if (wants.size && !wants.has(tag) && !(tag === "artificial" && wants.has("reef"))) return null;

  const { item: site, distanceFt: outFt } = nearest(latLon(place), sites);
  const roundTripMin = (2 * outFt) / speedFtMin;
  if (roundTripMin > maxScootMin || !(inArea(site.county) || inArea(place.county))) return null;
  const facts = [
    place.material || place.type,
    place.depthFt ? `${place.depthFt} ft` : "depth unknown",
    place.reliefFt && `${place.reliefFt} ft relief`
  ];
  return {
    site,
    target: place,
    title: place.name,
    detail:
      `${facts.filter(Boolean).join(", ")}. About ${Math.round(outFt / 3)} yd from ${site.name}, ` +
      `${Math.round(roundTripMin)} min round trip at ${speedFtMin} ft/min.`,
    reasons: [INTERESTS[tag]],
    score: 3 + ratingScore(site) - roundTripMin / maxScootMin
  };
}
