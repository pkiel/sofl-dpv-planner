import assert from "node:assert/strict";
import { test } from "node:test";
import { formatPoint, parseCoordinates } from "../js/core/coordinates.js";

const POINT = "25.70580, -80.07977";

test("coordinates are read in the formats GPS units and maps use", () => {
  for (const text of [
    "25.7058 -80.07977",
    " 25.7058,-80.07977 ",
    POINT,
    "(25.7058, \u221280.07977)",
    "25.7058 80.07977", // no sign: west
    "25.7058N 80.07977W",
    "W80.07977 N25.7058",
    "25 42.348 -80 4.7862",
    "25-42.348N 80-04.7862W",
    "N25° 42.348' W80° 04.7862'",
    "25°42'20.88\"N 80°04'47.172\"W"
  ]) {
    const p = parseCoordinates(text);
    assert.equal(p && formatPoint(p), POINT, text);
  }
});

test("names, partial input and points far from Florida are not coordinates", () => {
  for (const text of [
    "",
    "25.7058",
    "25.7058 -8",
    "Tenneco 25 80",
    "-80.07977 25.7058",
    "25 72.5 80 04.7",
    "25.7N 80.1E"
  ])
    assert.equal(parseCoordinates(text), null, text);
});
