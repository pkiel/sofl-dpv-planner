// A simple north-up sketch of a route for the plan sheet, scaled to fit, with a scale bar in yards.
// It can sit on a map picture from services/map-image.js.
import { SKETCH, sketchFrame } from "../core/sketch-frame.js";
import { html, nothing, svg } from "../../../shared/lib/dom.js";

const { width: WIDTH, height: HEIGHT } = SKETCH;
const MIN_BAR_PX = 50;
const BAR_YARDS = [25, 50, 100, 200, 250, 500, 1000, 2000];

export function routeSketch(points, path, background) {
  const { toPixels, ftPerPx } = sketchFrame(points);
  const line = path.map(p => toPixels(p).map(px).join()).join(" ");
  const barYards = BAR_YARDS.find(yd => (yd * 3) / ftPerPx > MIN_BAR_PX) || BAR_YARDS.at(-1);
  const barEnd = 12 + (barYards * 3) / ftPerPx;
  return html`
    <svg class=${background ? "sketch on-map" : "sketch"} viewBox="0 0 ${WIDTH} ${HEIGHT}" role="img" aria-label="Route sketch">
      <rect width=${WIDTH} height=${HEIGHT} rx="8"/>
      ${background ? mapPicture(background.url) : nothing}
      ${background ? svg`<polyline class="casing" points=${line}/>` : nothing}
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

const mapPicture = url => svg`
  <clipPath id="sketch-corners"><rect width=${WIDTH} height=${HEIGHT} rx="8"/></clipPath>
  <image href=${url} width=${WIDTH} height=${HEIGHT} preserveAspectRatio="none" clip-path="url(#sketch-corners)"/>`;

const stop = ([x, y], i) => svg`
  <g>
    <circle cx=${px(x)} cy=${px(y)} r="9" class=${i ? "stop" : "entry"}/>
    <text x=${px(x)} y=${px(y + 3.5)}>${i || "E"}</text>
  </g>`;
