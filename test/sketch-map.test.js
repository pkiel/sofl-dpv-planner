import assert from "node:assert/strict";
import { test } from "node:test";
import { SKETCH, sketchFrame } from "../js/core/sketch-frame.js";
import { tilesCovering } from "../js/services/map-image.js";

const ROUTE = [
  [25.7053, -80.0798],
  [25.7078, -80.0802],
  [25.7055, -80.0894]
];

test("the sketch's bounds line up with where it draws points", () => {
  const { toPixels, bounds } = sketchFrame(ROUTE);
  const close = (actual, expected) => actual.forEach((v, i) => assert.ok(Math.abs(v - expected[i]) < 1e-3));
  close(toPixels([bounds.north, bounds.west]), [0, 0]);
  close(toPixels([bounds.south, bounds.east]), [SKETCH.width, SKETCH.height]);
});

test("tiles cover the whole picture without gaps and stop at the deepest zoom", () => {
  const size = { width: 1020, height: 690 };
  const { bounds } = sketchFrame(ROUTE);
  for (const maxZoom of [19, 16]) {
    const tiles = tilesCovering(bounds, { ...size, maxZoom });
    assert.ok(tiles.every(t => t.z <= maxZoom));
    const edges = axis => tiles.flatMap(({ to }) => [to[axis], to[axis] + to[axis + 2]]);
    assert.ok(Math.min(...edges(0)) <= 0 && Math.max(...edges(0)) >= size.width);
    assert.ok(Math.min(...edges(1)) <= 0 && Math.max(...edges(1)) >= size.height);
    for (const { x, y, to } of tiles) {
      const right = tiles.find(t => t.x === x + 1 && t.y === y);
      if (right) assert.equal(right.to[0], to[0] + to[2]);
    }
  }
});
