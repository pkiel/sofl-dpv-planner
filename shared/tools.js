// The tools on the site, in menu order. The first one is the default page.
// To add a tool:
//   1. Add it here. icon is the inside of a 24 x 24 line-drawn SVG, as path data.
//   2. Add <main id="tool-<id>" class="tool-page hidden"></main> inside #app-view in index.html.
//   3. Export start(user) from its module. It runs once, the first time the tool is opened.
// Its address is then /?tool=<id>.
export const TOOLS = [
  {
    id: "dpv",
    name: "DPV Dive Planner",
    description: "Routes, conditions, gas and battery",
    icon: "M3 12h11a3.5 3.5 0 0 1 0 7H9m5-7 2.5-4H20a2.5 2.5 0 0 1 0 5h-3",
    load: () => import("../tools/dpv/start.js")
  },
  {
    id: "deco",
    name: "Deco Planner",
    description: "Open circuit and CCR schedules, gas and printable tables",
    icon: "M4 4v5h3l3 10h3v-4h3v-3h3V6h2",
    load: () => import("../tools/deco/start.js")
  }
];

/** The tool an address asks for, or the default one. */
export const toolFor = search => TOOLS.find(t => t.id === new URLSearchParams(search).get("tool")) ?? TOOLS[0];

/** A tool's address, relative to the site's page. */
export const toolUrl = (tool, path = "./") => (tool === TOOLS[0] ? path : `${path}?tool=${tool.id}`);
