// Phone layout: the map fills the screen and the side panel becomes a bottom sheet with three
// heights (peek, half, full). Drag the handle or tap it to change height. Map overlays (legend,
// Measure card, attribution) read --sheet-cover so they sit just above the sheet.
const mq = window.matchMedia("(max-width: 860px)");
export const isPhone = () => mq.matches;

let panel, handle, zone, map, state = "half", dragging = null;

function heights() {
  const H = zone.clientHeight;
  const seg = panel.querySelector(".seg");
  // Peek shows the handle and the tabs, nothing more.
  const peek = seg ? Math.round(seg.getBoundingClientRect().bottom - panel.getBoundingClientRect().top + 10) : 96;
  return { peek: Math.max(72, Math.min(peek, 140)), half: Math.round(H * 0.48), full: H - 8, H };
}

function apply(px, animate = true) {
  const { half } = heights();
  panel.classList.toggle("no-anim", !animate);
  document.documentElement.style.setProperty("--sheet-h", `${px}px`);
  // Overlays never climb above the half-way line; at full height the map is covered anyway.
  document.documentElement.style.setProperty("--sheet-cover", `${Math.min(px, half)}px`);
}

export function setSheet(next) {
  if (!panel || !isPhone()) return;
  state = next;
  if (next === "peek") panel.scrollTop = 0;
  panel.dataset.sheet = next;
  apply(heights()[next]);
  // Let Leaflet know the visible area may have changed once the sheet settles.
  setTimeout(() => map?.invalidateSize({ pan: false }), 280);
}
export const sheetState = () => state;

/** Padding for fitBounds so a route isn't hidden under the sheet. */
export function mapPadding() {
  if (!isPhone() || !panel) return {};
  const cover = Math.min(heights()[state], heights().half);
  return { paddingTopLeft: [10, 110], paddingBottomRight: [10, cover + 10] };
}

/** Center a point in the part of the map the sheet and search bar don't cover. */
export function centerOn(latlng, zoom) {
  if (!map) return;
  map.setView(latlng, zoom, { animate: false });
  if (!isPhone() || !panel) return;
  const cover = Math.min(heights()[state], heights().half);
  map.panBy([0, Math.round((cover - 110) / 2)], { animate: false });
}

export function initMobile(opts) {
  panel = opts.panel; handle = opts.handle; zone = opts.zone; map = opts.map;

  // Tap the handle: peek <-> half (or full -> half).
  handle.addEventListener("click", () => { if (!dragging?.moved) setSheet(state === "peek" ? "half" : state === "half" ? "peek" : "half"); });
  handle.addEventListener("keydown", e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); handle.click(); } });

  // Drag the handle to resize, then snap to the nearest height (with a flick to go one step further).
  handle.addEventListener("pointerdown", e => {
    if (!isPhone()) return;
    dragging = { y: e.clientY, h: panel.getBoundingClientRect().height, t: performance.now(), lastY: e.clientY, v: 0, moved: false };
    handle.setPointerCapture(e.pointerId);
  });
  handle.addEventListener("pointermove", e => {
    if (!dragging) return;
    const dy = dragging.y - e.clientY;
    if (Math.abs(dy) > 4) dragging.moved = true;
    const now = performance.now();
    dragging.v = (dragging.lastY - e.clientY) / Math.max(1, now - dragging.t); // px/ms, + is up
    dragging.t = now; dragging.lastY = e.clientY;
    const { peek, full } = heights();
    apply(Math.max(peek, Math.min(full, dragging.h + dy)), false);
  });
  const end = () => {
    if (!dragging) return;
    const d = dragging;
    if (d.moved) {
      const h = panel.getBoundingClientRect().height, hs = heights();
      const order = ["peek", "half", "full"];
      let next = order.reduce((a, b) => (Math.abs(hs[b] - h) < Math.abs(hs[a] - h) ? b : a));
      if (Math.abs(d.v) > 0.5) {
        const i = order.indexOf(state) + (d.v > 0 ? 1 : -1);
        next = order[Math.max(0, Math.min(2, i))];
      }
      setSheet(next);
    }
    setTimeout(() => { dragging = null; }, 0);
  };
  handle.addEventListener("pointerup", end);
  handle.addEventListener("pointercancel", end);

  // Tapping a tab while peeking opens the sheet so the tab is visible.
  panel.querySelectorAll(".tab[data-tab]").forEach(b => b.addEventListener("click", () => { if (state === "peek") setSheet("half"); }));

  const onChange = () => {
    if (isPhone()) setSheet(state);
    else { document.documentElement.style.removeProperty("--sheet-h"); document.documentElement.style.removeProperty("--sheet-cover"); }
    setTimeout(() => map?.invalidateSize({ pan: false }), 300);
  };
  mq.addEventListener("change", onChange);
  window.addEventListener("resize", () => { if (isPhone()) apply(heights()[state], false); });
  onChange();
}
