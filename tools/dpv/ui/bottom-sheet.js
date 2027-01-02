// Phone layout: the map fills the screen and the side panel becomes a bottom sheet with three heights.
// Drag the handle or tap it to change height. Map overlays (legend, Measure card, attribution) read
// --sheet-cover so they sit just above the sheet.
import { $, $$ } from "../../../shared/lib/dom.js";

const phone = matchMedia("(max-width: 860px)"); // keep in step with the phone styles in dpv.css and shared/style.css
const HEIGHTS = ["peek", "half", "full"];
const SETTLE_MS = 280; // a little longer than the sheet's CSS transition
const FLICK_PX_PER_MS = 0.5;

const panel = $("#panel");
const handle = $("#sheet-handle");
const zone = $("#tool-dpv");
const clamp = (value, min, max) => Math.max(min, Math.min(max, value));

let current = "half";
let onResize = () => {};

function heightsPx() {
  const screen = zone.clientHeight;
  // Peek shows the handle and the tabs, nothing more.
  const tabsBottom = $(".seg", panel).getBoundingClientRect().bottom - panel.getBoundingClientRect().top;
  return { peek: clamp(Math.round(tabsBottom + 10), 72, 140), half: Math.round(screen * 0.48), full: screen - 8 };
}

function applyHeight(px, { animate = true } = {}) {
  panel.classList.toggle("no-anim", !animate);
  const root = document.documentElement.style;
  root.setProperty("--sheet-h", `${px}px`);
  // Overlays never climb above the half-way line; at full height the map is covered anyway.
  root.setProperty("--sheet-cover", `${Math.min(px, heightsPx().half)}px`);
}

/** Moves the sheet to "peek", "half" or "full". Does nothing on desktop. */
export function setSheet(height) {
  if (!phone.matches) return;
  current = height;
  if (height === "peek") panel.scrollTop = 0;
  panel.dataset.sheet = height;
  applyHeight(heightsPx()[height]);
  setTimeout(onResize, SETTLE_MS);
}

/** Pixels of map hidden behind the sheet, or 0 on desktop. */
export function coveredBySheet() {
  if (!phone.matches) return 0;
  const heights = heightsPx();
  return Math.min(heights[current], heights.half);
}

/** onMapResize runs when the visible part of the map has changed size. */
export function initBottomSheet(onMapResize) {
  onResize = onMapResize;
  wireHandle();
  // Tapping a tab while peeking opens the sheet so the tab is visible.
  for (const tab of $$(".tab[data-tab]", panel)) {
    tab.addEventListener("click", () => current === "peek" && setSheet("half"));
  }
  const switchLayout = () => {
    if (phone.matches) return setSheet(current);
    for (const name of ["--sheet-h", "--sheet-cover"]) document.documentElement.style.removeProperty(name);
    setTimeout(onResize, SETTLE_MS);
  };
  phone.addEventListener("change", switchLayout);
  addEventListener("resize", () => phone.matches && applyHeight(heightsPx()[current], { animate: false }));
  switchLayout();
}

function wireHandle() {
  let drag = null;
  let wasDragged = false;

  handle.onclick = () => {
    if (!wasDragged) setSheet(current === "half" ? "peek" : "half");
  };
  handle.onkeydown = e => {
    if (e.key !== "Enter" && e.key !== " ") return;
    e.preventDefault();
    wasDragged = false;
    handle.click();
  };
  handle.onpointerdown = e => {
    if (!phone.matches) return;
    wasDragged = false;
    drag = { startY: e.clientY, startHeight: panel.offsetHeight, y: e.clientY, at: performance.now(), velocity: 0 };
    handle.setPointerCapture(e.pointerId);
  };
  handle.onpointermove = e => {
    if (!drag) return;
    const now = performance.now();
    const dragged = drag.startY - e.clientY;
    if (Math.abs(dragged) > 4) wasDragged = true;
    drag.velocity = (drag.y - e.clientY) / Math.max(1, now - drag.at); // px/ms, + is up
    drag.y = e.clientY;
    drag.at = now;
    const { peek, full } = heightsPx();
    applyHeight(clamp(drag.startHeight + dragged, peek, full), { animate: false });
  };
  handle.onpointerup = handle.onpointercancel = () => {
    if (drag && wasDragged) setSheet(heightAfterDrag(drag.velocity));
    drag = null;
  };
}

/** The nearest height, or one step further in the direction of a flick. */
function heightAfterDrag(velocity) {
  if (Math.abs(velocity) > FLICK_PX_PER_MS) {
    return HEIGHTS[clamp(HEIGHTS.indexOf(current) + Math.sign(velocity), 0, HEIGHTS.length - 1)];
  }
  const px = heightsPx();
  const distance = height => Math.abs(px[height] - panel.offsetHeight);
  return HEIGHTS.reduce((a, b) => (distance(b) < distance(a) ? b : a));
}
