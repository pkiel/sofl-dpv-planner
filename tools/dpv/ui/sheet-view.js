// The full-screen printable sheet, for your own plans and for public share links.
import { $, html, render, setMessage, show } from "../../../shared/lib/dom.js";
import { SKETCH, sketchFrame } from "../core/sketch-frame.js";
import { readLocal, writeLocal } from "../../../shared/lib/storage.js";
import { mapImage } from "../services/map-image.js";
import { currentUser, demoMode, getSharedPlan, isMember, savePlan } from "../../../shared/services/store.js";
import { planSheet } from "./plan-sheet.js";

const APP_TITLE = document.title;
const MAP_KEY = "dpv_sheet_map"; // the map background last chosen on this device
const MAP_SCALE = 3; // picture pixels per sketch pixel, about 290 dpi on paper
const body = $("#sheet-body");
const mapPicker = $("#sheet-map");

let openPlan = null;
let drawing = 0; // counts redraws, so a slow map can't replace a newer choice

export const shareUrl = token => `${location.origin}${location.pathname}?share=${token}`;

export function initSheetView() {
  $("#sheet-close").onclick = () => {
    toggle(false);
    openPlan = null;
    drawing++;
    document.title = APP_TITLE;
  };
  mapPicker.onchange = () => {
    try {
      writeLocal(MAP_KEY, mapPicker.value);
    } catch {
      // Storage is blocked; the choice still works for this sheet.
    }
    draw();
  };
  $("#sheet-print").onclick = () => window.print();
}

function toggle(open) {
  show($("#sheet-view"), open);
  document.body.classList.toggle("sheet-open", open);
}

export function showSheet(plan) {
  openPlan = plan;
  mapPicker.value = readLocal(MAP_KEY, "");
  if (mapPicker.selectedIndex < 0) mapPicker.value = "";
  show($("#sheet-map-field"), hasSketch(plan));
  document.title = `${plan.name} · DPV plan`;
  toggle(true);
  draw();
}

const routePoints = plan => plan.inputs?.route?.points || [];
const hasSketch = plan => routePoints(plan).length > 1;

/** Draws the sheet right away with a bare sketch, then puts the chosen map behind the route once it loads. */
async function draw() {
  const plan = openPlan;
  const turn = ++drawing;
  const message = $("#sheet-map-msg");
  const print = $("#sheet-print");
  const url = plan.share_token ? shareUrl(plan.share_token) : "";
  const id = hasSketch(plan) && mapPicker.value;
  render(planSheet(plan, { url }), body);
  setMessage(message, id ? "Loading map…" : "", "muted");
  print.disabled = Boolean(id); // a print now would miss the map
  if (!id) return;
  try {
    const size = { width: SKETCH.width * MAP_SCALE, height: SKETCH.height * MAP_SCALE };
    const background = await mapImage(id, sketchFrame(routePoints(plan)).bounds, size);
    if (turn !== drawing) return;
    render(planSheet(plan, { url, background }), body);
    setMessage(message, "");
  } catch (err) {
    console.warn(err);
    if (turn !== drawing) return;
    setMessage(message, "Map didn't load, so the sketch is plain.");
  }
  print.disabled = false;
}

function showNotice(title, text) {
  render(html`<article class="sheet"><h1>${title}</h1><p class="muted">${text}</p></article>`, body);
  show($("#sheet-print"), false);
  show($("#sheet-map-field"), false);
  toggle(true);
}

/** Opens the plan behind a public link, with no account needed. */
export async function showSharedPlan(token) {
  show($("#sheet-close"), false);
  show($("#sheet-open-app"));
  try {
    const plan = await getSharedPlan(token);
    if (!plan) return showNotice("This plan isn't shared anymore", "Ask the diver for a new link.");
    showSheet(plan);
    offerCopy(plan);
  } catch (err) {
    showNotice("Couldn't load this plan", err.message);
  }
}

/** Signed-in members can keep their own copy. */
async function offerCopy({ id, owner_name, created_at, updated_at, ...plan }) {
  const member = !demoMode && (await currentUser()) && (await isMember().catch(() => false));
  if (!member) return;
  const button = $("#sheet-copy");
  show(button);
  button.onclick = async () => {
    try {
      await savePlan(plan);
      button.textContent = "Saved to your plans";
      button.disabled = true;
    } catch (err) {
      alert(err.message);
    }
  };
}
