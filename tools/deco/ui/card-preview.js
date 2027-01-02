// A card page from core/card.js on screen, exactly as the PDF will look.
import { html, nothing, svg } from "../../../shared/lib/dom.js";

const shape = (s, height) => {
  const stroke = s.stroke ?? "none";
  switch (s.type) {
    case "rect":
      return svg`<rect x=${s.x} y=${height - s.y - s.h} width=${s.w} height=${s.h} fill=${s.fill ?? "none"} stroke=${stroke} stroke-width=${s.line} />`;
    case "text":
      return svg`<text x=${s.x} y=${height - s.y} font-size=${s.size} font-weight=${s.bold ? 700 : 400} fill=${s.color} text-anchor=${s.align === "left" ? "start" : "middle"}>${s.text.replaceAll("  ", "\u00a0 ")}</text>`;
    case "ellipse":
      return svg`<ellipse cx=${s.cx} cy=${height - s.cy} rx=${s.rx} ry=${s.ry} fill="none" stroke=${stroke} stroke-width=${s.line} />`;
    case "diamond": {
      const y = height - s.cy;
      const points = `${s.cx},${y - s.ry} ${s.cx + s.rx},${y} ${s.cx},${y + s.ry} ${s.cx - s.rx},${y}`;
      return svg`<polygon points=${points} fill="none" stroke=${stroke} stroke-width=${s.line} />`;
    }
    default:
      return nothing;
  }
};

export const cardPreview = ({ width, height, shapes }, i, pages) => html`
  <svg class="deco-card" viewBox="0 0 ${width} ${height}" role="img" aria-label="Card ${i + 1} of ${pages.length}">${shapes.map(s => shape(s, height))}</svg>`;
