import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { isOnLand } from "../../../shared/lib/geo.js";

const { coast } = JSON.parse(readFileSync(new URL("../data/parking.json", import.meta.url), "utf8"));

test("water is told from land on both sides of the barrier islands", () => {
  const water = {
    "offshore wreck depth": [25.7058, -80.07977],
    "off Pompano": [26.2155, -80.089],
    "Biscayne Bay": [25.83, -80.16],
    "Intracoastal at Palm Beach": [26.7, -80.046]
  };
  const land = {
    "South Beach": [25.78, -80.135],
    "Key Biscayne": [25.692, -80.165],
    "Lauderdale-by-the-Sea": [26.19, -80.098],
    "West Palm Beach": [26.71, -80.06]
  };
  for (const [name, p] of Object.entries(water)) assert.equal(isOnLand(p, coast), false, name);
  for (const [name, p] of Object.entries(land)) assert.equal(isOnLand(p, coast), true, name);
});
