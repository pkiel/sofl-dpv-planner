// A simple north-up sketch of a route for the plan sheet, scaled to fit, with a scale bar in yards.
import { html, svg } from "../lib/dom.js";

const WIDTH = 340;
const HEIGHT = 230;
const PADDING = 26;
const FT_PER_DEGREE = 364000; // of latitude
const MIN_BAR_PX = 50;
const BAR_YARDS = [25, 50, 100, 200, 250, 500, 1000, 2000];

export function routeSketch(points, path) {
  const { toPixels, ftPerPx } = fitToBox(points);
  const line = path.map(p => toPixels(p).map(px).join()).join(" ");
  const barYards = BAR_YARDS.find(yd => (yd * 3) / ftPerPx > MIN_BAR_PX) || BAR_YARDS.at(-1);
  const barEnd = 12 + (barYards * 3) / ftPerPx;
  return html`
    <svg class="sketch" viewBox="0 0 ${WIDTH} ${HEIGHT}" role="img" aria-label="Route sketch">
      <rect width=${WIDTH} height=${HEIGHT} rx="8"/>
      <polyline points=${line}/>
      ${points.map((p, i) => stop(toPixels(p), i))}
      <g class="north"><path d="M${WIDTH - 18} 30 l-6 12 h12z"/><text x=${WIDTH - 18} y="24">N</text></g>
      <g class="scale">
        <line x1="12" y1=${HEIGHT - 12} x2=${px(barEnd)} y2=${HEIGHT - 12}/>
        <text x=${px((12 + barEnd) / 2)} y=${HEIGHT - 17}>${barYards} yd</text>
      </g>
    </svg>`;
}

const px = value => value.toFixed(1);

const stop = ([x, y], i) => svg`
  <g>
    <circle cx=${px(x)} cy=${px(y)} r="9" class=${i ? "stop" : "entry"}/>
    <text x=${px(x)} y=${px(y + 3.5)}>${i || "E"}</text>
  </g>`;

/** Scales [lat, lon] points to fill the sketch, centered. */
function fitToBox(points) {
  const midLat = points.reduce((sum, [lat]) => sum + lat, 0) / points.length;
  const lonScale = Math.cos((midLat * Math.PI) / 180);
  const project = ([lat, lon]) => [lon * lonScale, -lat];
  const [xs, ys] = [0, 1].map(axis => points.map(p => project(p)[axis]));
  const [minX, minY] = [Math.min(...xs), Math.min(...ys)];
  const [spanX, spanY] = [Math.max(...xs) - minX, Math.max(...ys) - minY];
  const scale = Math.min((WIDTH - 2 * PADDING) / Math.max(spanX, 1e-6), (HEIGHT - 2 * PADDING) / Math.max(spanY, 1e-6));
  const [left, top] = [(WIDTH - spanX * scale) / 2, (HEIGHT - spanY * scale) / 2];
  const toPixels = p => {
    const [x, y] = project(p);
    return [left + (x - minX) * scale, top + (y - minY) * scale];
  };
  return { toPixels, ftPerPx: FT_PER_DEGREE / scale };
}
