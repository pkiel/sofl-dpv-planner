// Lists every module the default tool needs up front in index.html, so the browser fetches them all at once
// instead of discovering them import by import. Run after adding, moving or removing a module:
//   npm run preloads
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const START = "<!-- preloads: npm run preloads -->";
const END = "<!-- /preloads -->";

function collect(file, found = new Set()) {
  if (found.has(file)) return found;
  found.add(file);
  if (file.includes("vendor")) return found;
  for (const [, path] of readFileSync(file, "utf8").matchAll(/ from "(\.[^"]+)"/g)) {
    collect(join(dirname(file), path), found);
  }
  return found;
}

/** index.html with an up-to-date preload list. */
export function withPreloads(html) {
  const found = collect(join(ROOT, "shared/app.js"));
  collect(join(ROOT, "tools/dpv/start.js"), found); // the default tool; the others load when they're opened
  const links = [...found].map(file => `  <link rel="modulepreload" href="${relative(ROOT, file)}">\n`).sort();
  const [before, rest] = html.split(START);
  return `${before}${START}\n${links.join("")}  ${END}${rest.split(END)[1]}`;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const page = join(ROOT, "index.html");
  writeFileSync(page, withPreloads(readFileSync(page, "utf8")));
}
