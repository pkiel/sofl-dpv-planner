// How a route fits the plan sheet's sketch: north up, centered, one scale in both directions.
const FT_PER_DEGREE = 364000; // of latitude
const PADDING = 26;
export const SKETCH = { width: 340, height: 230 };

/**
 * Scales [lat, lon] points to fill the sketch. Returns toPixels(point), ftPerPx and the
 * { north, south, east, west } that the whole sketch covers.
 */
export function sketchFrame(points) {
  const { width, height } = SKETCH;
  const midLat = points.reduce((sum, [lat]) => sum + lat, 0) / points.length;
  const lonScale = Math.cos((midLat * Math.PI) / 180);
  const project = ([lat, lon]) => [lon * lonScale, -lat];
  const [xs, ys] = [0, 1].map(axis => points.map(p => project(p)[axis]));
  const [minX, minY] = [Math.min(...xs), Math.min(...ys)];
  const [spanX, spanY] = [Math.max(...xs) - minX, Math.max(...ys) - minY];
  const scale = Math.min((width - 2 * PADDING) / Math.max(spanX, 1e-6), (height - 2 * PADDING) / Math.max(spanY, 1e-6));
  const [left, top] = [(width - spanX * scale) / 2, (height - spanY * scale) / 2];
  const toPixels = p => {
    const [x, y] = project(p);
    return [left + (x - minX) * scale, top + (y - minY) * scale];
  };
  const west = (minX - left / scale) / lonScale;
  const north = top / scale - minY;
  const bounds = { north, west, south: north - height / scale, east: west + width / scale / lonScale };
  return { toPixels, bounds, ftPerPx: FT_PER_DEGREE / scale };
}
