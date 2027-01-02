// Lays the pragmatic tables out on A6 cards. Returns pages of plain shapes that pdf.js writes to a file and
// ui/card-preview.js draws on screen, so the two always look the same. Points, from the bottom left like a PDF.
// Ported from Patrick's pdf_tables.py.
import { textWidth } from "./pdf.js";

const MM = 72 / 25.4;
const A6 = [105 * MM, 148 * MM];
const MARGIN = 4 * MM;
const HEADER_H = 5 * MM;
const FOOTER_SIZE = 4.4;
const FOOTER_H = FOOTER_SIZE + 0.9 + 1.5 * MM;
const DEPTH_W = 8.5 * MM;
const NAME_W = 12 * MM;
const GAS_W = 9.5 * MM;
const MAX_ROW_H = 5 * MM;
const GAP_ROWS = 0.45; // space between depths, in rows

const BLUE = "#406bb0";
const BLACK = "#000000";
const WHITE = "#ffffff";
const LABEL_FILL = "#ededed";
const GAS_FILL = { oxygen: "#cce6bf", nitrox: "#fce69e", trimix: "#dbd1ed" };

const KEY_SIZE = 5.5;
const KEY_MARK = 2.6; // half the size of the circle or diamond
const KEY_GAP = 10;

/** What the circles and diamonds on a page mean, centered at the bottom. Nothing for a mark the page doesn't have. */
function markKey({ width, shapes }, smallBottle, largeBottle) {
  const items = [
    { type: "ellipse", text: `deco gas fits in ${smallBottle} cu ft` },
    { type: "diamond", text: `needs more than ${largeBottle} cu ft` }
  ].filter(({ type }) => shapes.some(s => s.type === type));
  const itemW = ({ text }) => 2 * KEY_MARK + 2.5 + textWidth(text, KEY_SIZE);
  let x = (width - items.reduce((sum, item) => sum + itemW(item), KEY_GAP * (items.length - 1))) / 2;
  for (const item of items) {
    const center = { cx: x + KEY_MARK, cy: MARGIN + KEY_SIZE * 0.36, rx: KEY_MARK, ry: KEY_MARK };
    shapes.push({ type: item.type, ...center, stroke: BLACK, line: 0.45 });
    const label = { text: item.text, size: KEY_SIZE, color: BLACK, align: "left" };
    shapes.push({ type: "text", x: x + 2 * KEY_MARK + 2.5, y: MARGIN, ...label });
    x += itemW(item) + KEY_GAP;
  }
}

/** pages: [{ width, height, shapes }] for one table from pragmaticTables(). */
function layoutTable({ header, footer, blocks, withGas }, { orientation, perPage, smallBottle, largeBottle }) {
  const [width, height] = orientation === "landscape" ? [...A6].reverse() : A6;
  const columns = Math.max(...blocks.map(b => b.times.length));
  const mostRows = Math.max(...blocks.map(b => b.rows.length));
  const room = height - 2 * MARGIN - HEADER_H - FOOTER_H;
  const rowH = Math.min(MAX_ROW_H, room / (perPage * (mostRows + 1 + GAP_ROWS)));
  const columnW = (width - 2 * MARGIN - DEPTH_W - NAME_W - (withGas ? GAS_W : 0)) / columns;
  const size = Math.max(4.5, Math.min(9, rowH * 0.62, columnW * 0.48)); // room for 3 digits
  const pages = [];
  let shapes;
  let y;
  let onPage;

  function startPage() {
    shapes = [];
    pages.push({ width, height, shapes });
    const fits = (width - 2 * MARGIN) / textWidth(header, 1, true);
    const headerSize = Math.min(size + 1.5, 9.5, fits);
    const top = height - MARGIN - headerSize;
    shapes.push({ type: "text", x: width / 2, y: top, text: header, size: headerSize, bold: true, color: BLACK });
    shapes.push({
      type: "text",
      x: MARGIN,
      y: MARGIN,
      text: footer,
      size: FOOTER_SIZE,
      color: "#595959",
      align: "left"
    });
    y = height - MARGIN - HEADER_H;
    onPage = 0;
  }

  function cell(x, w, text, { fill, bold = false, color = BLACK, border = true, align = "center", mark } = {}) {
    if (fill || border) shapes.push({ type: "rect", x, y, w, h: rowH, fill, stroke: border ? BLACK : null, line: 0.6 });
    if (!text) return;
    const textY = y + (rowH - size * 0.72) / 2;
    const textX = align === "center" ? x + w / 2 : x + 1.2;
    shapes.push({ type: "text", x: textX, y: textY, text, size, bold, color, align });
    if (!mark) return;
    const [cx, cy] = [x + w / 2, y + rowH / 2];
    const textW = textWidth(text, size, bold);
    if (mark === "diamond") {
      const ry = rowH * 0.49;
      const rx = Math.min(w * 0.49, Math.max(ry, textW / 2 + ry * 0.75));
      shapes.push({ type: "diamond", cx, cy, rx, ry, stroke: color, line: 0.45 });
    } else {
      const ry = Math.min(rowH * 0.46, w * 0.42);
      shapes.push({ type: "ellipse", cx, cy, rx: Math.max(ry, textW / 2 + 1.6), ry, stroke: color, line: 0.45 });
    }
  }

  function row(name, cells, { nameStyle, bold = false, gas = "", gasStyle } = {}) {
    y -= rowH;
    cell(MARGIN + DEPTH_W, NAME_W, name, nameStyle);
    const left = MARGIN + DEPTH_W + NAME_W;
    cells.forEach(({ text, mark }, i) => {
      const colors = i % 2 ? {} : { fill: BLUE, color: WHITE };
      cell(left + i * columnW, columnW, text, { ...colors, bold, mark });
    });
    if (withGas) cell(left + cells.length * columnW, GAS_W, gas, gasStyle);
  }

  startPage();
  for (const block of blocks) {
    const blockH = rowH * (1 + block.rows.length);
    if (onPage && (onPage >= perPage || y - blockH < MARGIN + FOOTER_H - 0.5)) startPage();
    onPage++;
    const headStyle = { bold: true, border: false, align: "left" };
    const times = block.times.map(minutes => ({ text: `${minutes}` }));
    const minGas = block.minGas === null ? "" : `MG: ${block.minGas}`;
    row(minGas, times, { nameStyle: headStyle, bold: true, gas: "Gas", gasStyle: { bold: true } });
    cell(MARGIN, DEPTH_W, `${block.depth}'`, headStyle);
    for (const r of block.rows) {
      const fill = ["Deco", "Run Time"].includes(r.name) ? LABEL_FILL : undefined;
      row(r.name, r.cells, { nameStyle: { bold: true, fill }, gas: r.gas, gasStyle: { fill: GAS_FILL[r.kind] } });
    }
    y -= rowH * GAP_ROWS;
  }
  for (const page of pages) markKey(page, smallBottle, largeBottle);
  return pages;
}

/** Every table's pages, in order. */
export const layoutCards = (tables, options) => tables.flatMap(table => layoutTable(table, options));
