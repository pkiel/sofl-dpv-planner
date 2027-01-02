// The dive profile: depth over time with the ceiling. Hover or drag to read a minute.
import { html, svg } from "../../../shared/lib/dom.js";
import { profilePoints } from "../core/plan.js";
import { gasLabel } from "../core/setup.js";

const HEIGHT = 230;
const PAD = { top: 10, right: 12, bottom: 24, left: 38 };
const MIN_TICK_PX = 56;

/** A round step that gives at most `most` ticks. */
function tickStep(max, most, steps) {
  return steps.find(step => max / step <= most) ?? steps.at(-1);
}
const ticks = (max, step) => Array.from({ length: Math.floor(max / step) + 1 }, (_, i) => i * step);

export function profileChart(plan, width) {
  const points = profilePoints(plan);
  const maxMinute = points.at(-1).minute;
  const depthStep = tickStep(Math.max(...points.map(p => p.depth)) * 1.05, 6, [10, 20, 50, 100]);
  const maxDepth = Math.max(...points.map(p => p.depth)) * 1.05;
  const plot = { w: width - PAD.left - PAD.right, h: HEIGHT - PAD.top - PAD.bottom };
  const x = minute => PAD.left + (minute / maxMinute) * plot.w;
  const y = depth => PAD.top + (depth / maxDepth) * plot.h;
  const path = key =>
    points.map((p, i) => `${i ? "L" : "M"}${x(p.minute).toFixed(1)},${y(p[key]).toFixed(1)}`).join("");
  const minuteStep = tickStep(maxMinute, plot.w / MIN_TICK_PX, [5, 10, 15, 20, 30, 60, 120, 240, 480]);

  function read(e) {
    const chart = e.currentTarget;
    const box = chart.getBoundingClientRect();
    const minute = ((e.clientX - box.left - PAD.left) / plot.w) * maxMinute;
    const p = points.reduce((a, b) => (Math.abs(b.minute - minute) < Math.abs(a.minute - minute) ? b : a));
    const [cursor, dot, tip] = [".deco-cursor", ".deco-dot", ".deco-tip"].map(s => chart.querySelector(s));
    cursor.setAttribute("x1", x(p.minute));
    cursor.setAttribute("x2", x(p.minute));
    dot.setAttribute("cx", x(p.minute));
    dot.setAttribute("cy", y(p.depth));
    chart.classList.add("reading");
    const mode = p.setpoint === null ? gasLabel(p.gas) : `loop, SP ${p.setpoint}`;
    const ceiling = p.ceiling > 0.5 ? `ceiling ${Math.ceil(p.ceiling)} ft` : "no ceiling";
    tip.textContent = `${p.minute} min · ${Math.round(p.depth)} ft · ${ceiling} · ${mode}`;
  }

  return html`
    <div class="deco-chart" @pointermove=${read} @pointerdown=${read} @pointerleave=${e => e.currentTarget.classList.remove("reading")}>
      <svg width=${width} height=${HEIGHT} role="img" aria-label="Depth over time. The schedule below has the same numbers.">
        ${ticks(maxDepth, depthStep).map(
          d =>
            svg`<line class="deco-grid" x1=${PAD.left} x2=${width - PAD.right} y1=${y(d)} y2=${y(d)} /><text class="deco-axis" x=${PAD.left - 6} y=${y(d) + 3.5} text-anchor="end">${d}</text>`
        )}
        ${ticks(maxMinute, minuteStep).map(
          m => svg`<text class="deco-axis" x=${x(m)} y=${HEIGHT - 7} text-anchor="middle">${m}</text>`
        )}
        <path class="deco-ceiling" d="${path("ceiling")}L${x(maxMinute)},${y(0)}L${x(0)},${y(0)}Z" />
        <path class="deco-depth" d=${path("depth")} />
        <line class="deco-cursor" y1=${PAD.top} y2=${PAD.top + plot.h} />
        <circle class="deco-dot" r="4" />
      </svg>
      <p class="deco-legend">
        <span class="deco-keys"><i class="depth"></i>Depth (ft) <i class="ceiling"></i>Ceiling <span class="muted">over minutes</span></span>
        <span class="deco-tip"></span>
      </p>
    </div>`;
}
