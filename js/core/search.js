// Name search for wrecks, reefs, corals and beaches, including the names ships had before they were
// renamed for a sponsor: FWC's "Cleve Jones, Sr." is described as `232' Steel Freighter, the "Jupiter Star"`.
const MAX_RESULTS = 40; // the list scrolls; enough for numbered series such as Eternal Reef #1 to #52
const MIN_QUERY = 2;

const normalize = text =>
  (text || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[^a-z0-9 ]/g, "")
    .replace(/\s+/g, " ")
    .trim();
const squash = text => normalize(text).replaceAll(" ", "");

const QUOTED_NAME = /["\u201c]([^"\u201d]{2,60})["\u201d]/g;
const AKA_NAME = /\bAKA\s+([A-Z][\w'&-]*(?:\s+[A-Z][\w'&-]*)*)/g;
const NEIGHBOR = /\bnear\b[^.]{0,30}$/i; // "sits near the "X"": the quoted name is another wreck

/** Other ship names mentioned in a place's description. */
export function otherNames({ name, description = "" }) {
  const quoted = [...description.matchAll(QUOTED_NAME)]
    .filter(m => !NEIGHBOR.test(description.slice(0, m.index)))
    .map(m => m[1].trim().replace(/[.,;]$/, ""));
  const aka = [...description.matchAll(AKA_NAME)].map(m => m[1]);

  const own = squash(name);
  const found = new Map();
  for (const other of [...quoted, ...aka]) {
    const key = squash(other);
    if (key.length > 1 && !own.includes(key) && !found.has(key)) found.set(key, other);
  }
  return [...found.values()];
}

/**
 * Prepares places for searching. Text is normalized once here instead of on every key press.
 * items: [{ name, kind, aliases?, text?, ... }]; other properties are passed through to the results.
 */
export const buildIndex = items =>
  items.map(item => ({
    item,
    name: normalize(item.name),
    aliases: (item.aliases || []).map(alias => ({ alias, key: normalize(alias) })),
    text: normalize(item.text)
  }));

/** Best matches: current name first, then a former name, then anything in the description. */
export function searchIndex(index, input) {
  const query = normalize(input);
  if (query.length < MIN_QUERY) return [];
  const words = query.split(" ");
  const matches = text => words.every(word => text.includes(word));

  const hits = [];
  for (const { item, name, aliases, text } of index) {
    const hit = (rank, via) =>
      hits.push({ rank, length: name.length, item: via ? { ...item, kind: `${via} · ${item.kind}` } : item });
    const former = aliases.find(a => matches(a.key));
    if (matches(name)) hit(name.startsWith(query) ? 0 : 1);
    else if (former) hit(former.key.startsWith(query) ? 2 : 3, `the “${former.alias}”`);
    else if (matches(text)) hit(4, "in description");
  }
  return hits
    .sort((a, b) => a.rank - b.rank || a.length - b.length)
    .slice(0, MAX_RESULTS)
    .map(h => h.item);
}
