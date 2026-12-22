import assert from "node:assert/strict";
import { test } from "node:test";
import { buildLegs, detourOptions, optimizeOrder, routeShape } from "../js/core/route.js";

const entry = [26.0, -80.1];
const east = yards => [26.0, -80.1 + (yards * 3) / 328000];
const options = { speedFtMin: 100, returnMode: "retrace" };

test("retracing visits every stop twice and turns at the last one", () => {
  const route = buildLegs([entry, east(100), east(200)], options);
  assert.equal(route.legs.length, 4);
  assert.deepEqual(
    route.legs.map(leg => leg.returning),
    [false, false, true, true]
  );
  assert.ok(Math.abs(route.turnMin * 2 - route.totalStillMin) < 1e-9);
});

test("headings are magnetic: true plus 7 degrees", () => {
  const [out] = buildLegs([entry, east(100)], options).legs;
  assert.equal(Math.round(out.bearingMag), 97);
});

test("a cross current stronger than the scooter makes the route impossible", () => {
  const route = buildLegs([entry, east(100)], { ...options, currentKn: 1.5, currentDirTo: 0 });
  assert.equal(route.totalCurrentMin, Infinity);
});

test("best order visits stops along the way out", () => {
  const [a, b, c] = [east(100), east(200), east(300)];
  assert.deepEqual(optimizeOrder(entry, [c, a, b], { ...options, returnMode: "none" }), [a, b, c]);
  const many = Array.from({ length: 9 }, (_, i) => east(100 * (i + 1)));
  assert.deepEqual(optimizeOrder(entry, [...many].reverse(), { ...options, returnMode: "none" }), many);
});

test("a place on the way costs no detour and slots in between", () => {
  const [option] = detourOptions([entry, east(200)], [{ p: east(100), name: "Wreck" }], options, 5);
  assert.equal(option.index, 1);
  assert.ok(option.extraMin < 0.01);
});

test("the shape of a route is its farthest point from the start", () => {
  const points = [entry, east(300), east(100)];
  const shape = routeShape(points, buildLegs(points, options), { speedFtMin: 100, depthFt: 40 });
  assert.ok(Math.abs(shape.outFt - 900) < 15);
  assert.ok(Math.abs(shape.outMin - 9) < 0.15);
});
