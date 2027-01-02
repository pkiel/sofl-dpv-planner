import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { TOOLS, toolFor, toolUrl } from "../js/core/tools.js";

test("the DPV planner is the default, so invite, alert and old links still open it", () => {
  for (const search of ["", "?invite=reef-crew", "?site=breakers&date=2026-12-20", "?tool=nope"]) {
    assert.equal(toolFor(search).id, "dpv");
  }
});

test("every tool has its own address and a container in index.html", () => {
  const page = readFileSync(new URL("../index.html", import.meta.url), "utf8");
  assert.equal(toolUrl(TOOLS[0], "/"), "/");
  for (const tool of TOOLS) {
    assert.equal(toolFor(new URL(toolUrl(tool), "https://example.com").search), tool);
    assert.ok(page.includes(`<main id="tool-${tool.id}" `), tool.id);
  }
});
