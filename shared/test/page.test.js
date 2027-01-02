import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { withPreloads } from "../../scripts/update-preloads.mjs";

test("index.html preloads every module (run `npm run preloads` if this fails)", () => {
  const html = readFileSync(new URL("../../index.html", import.meta.url), "utf8");
  assert.equal(withPreloads(html), html);
});
