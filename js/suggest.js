// Dive suggestions without AI: a preferences object (from the form or from free text) is matched
// against preset beach sites and FWC artificial reefs reachable from a beach entry.
// Later, an AI chat can produce the same preferences object and reuse this.
import { distanceFt } from "./geo.js";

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

const KEYWORDS = [
  [/wreck|ship|barge|tug|freighter/i, "wreck"],
  [/ledge|overhang|lobster/i, "ledges"],
  [/reef|coral|fish/i, "reef"],
  [/staghorn|elkhorn|acropora|cervicornis|palmata|coral/i, "coral"],
  [/turtle/i, "turtles"],
  [/macro|seahorse|frogfish|octopus|nudibranch|critter|muck|blue heron|bridge/i, "macro"],
  [/module|reef ?ball|artificial/i, "artificial"],
  [/shallow|easy|beginner|new to|first/i, "shallow"]
];

// Free-text to preferences. Simple keyword rules; an AI model can replace this later.
export function parseRequest(text) {
  const interests = new Set();
  for (const [re, tag] of KEYWORDS) if (re.test(text)) interests.add(tag);
  const prefs = { interests };
  const depth = text.match(/(?:under|less than|max(?:imum)?|no deeper than|<)\s*(\d{2,3})\s*(?:ft|feet|')/i) || text.match(/(\d{2,3})\s*(?:ft|feet|')\s*(?:max|or less)/i);
  if (depth) prefs.maxDepthFt = +depth[1];
  const time = text.match(/(\d{2,3})\s*(?:min|minutes)/i);
  if (time) prefs.maxScootMin = +time[1];
  if (/palm beach|jupiter|juno|riviera|lake worth|delray|boynton/i.test(text)) prefs.area = "Palm Beach";
  if (/broward|lauderdale|pompano|hillsboro|deerfield/i.test(text)) prefs.area = "Broward";
  if (/miami|key biscayne|dade/i.test(text)) prefs.area = "Miami-Dade";
  return prefs;
}

export function suggestDives({ sites, reefs = [], coral = null, prefs, speedFtMin = 100, ratings = {} }) {
  const want = prefs.interests || new Set();
  const maxDepth = prefs.maxDepthFt || 60;
  const maxScoot = prefs.maxScootMin || 40;
  const out = [];
  const condScore = id => ({ Good: 2, Fair: 0.5, Poor: -3 }[ratings[id]] ?? 0);
  const inArea = s => !prefs.area || (s.county || s.area || "").includes(prefs.area);

  const reachFt = maxScoot * speedFtMin / 2;
  for (const s of sites) {
    if (!inArea(s)) continue;
    const acro = (coral?.acropora || []).filter(a => distanceFt([s.lat, s.lon], [a.lat, a.lon]) <= reachFt).length;
    const hits = (s.features || []).filter(f => want.has(f));
    if (want.has("coral") && acro) hits.push("coral");
    if (want.size && !hits.length) continue;
    const depth = s.typicalDepthFt || 20;
    if (depth > maxDepth) continue;
    out.push({
      kind: "site", site: s, target: null, title: s.name,
      detail: `Beach dive, typically ${depth} ft. ${s.notes}${acro ? ` ${acro} staghorn/elkhorn sightings recorded within scooter range.` : ""}`,
      reasons: hits.map(h => INTERESTS[h]),
      score: hits.length * 3 + condScore(s.id) + (want.has("shallow") && depth <= 25 ? 1 : 0)
    });
  }

  for (const r of reefs) {
    if (r.depthFt > maxDepth) continue;
    if (!r.depthFt && /^(Charted|Unidentified) wreck$/.test(r.name)) continue; // unnamed, unknown depth
    const tag = /vessel/i.test(r.type) ? "wreck" : "artificial";
    if (want.size && !want.has(tag) && !(tag === "artificial" && want.has("reef"))) continue;
    let best = null;
    for (const s of sites) {
      const d = distanceFt([s.lat, s.lon], [r.lat, r.lon]);
      if (!best || d < best.d) best = { s, d };
    }
    if (!best || !inArea(best.s) && !(prefs.area && (r.county || "").includes(prefs.area))) continue;
    const roundTrip = 2 * best.d / speedFtMin;
    if (roundTrip > maxScoot) continue;
    out.push({
      kind: "reef", site: best.s, target: r, title: r.name,
      detail: `${r.material || r.type}, ${r.depthFt ? r.depthFt + " ft" : "depth unknown"}${r.reliefFt ? `, ${r.reliefFt} ft relief` : ""}. About ${Math.round(best.d / 3)} yd from ${best.s.name}, ${Math.round(roundTrip)} min round trip at ${speedFtMin} ft/min.`,
      reasons: [INTERESTS[tag]],
      score: 3 + condScore(best.s.id) - roundTrip / maxScoot
    });
  }
  return out.sort((a, b) => b.score - a.score).slice(0, 12);
}
