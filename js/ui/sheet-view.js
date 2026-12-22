// The full-screen printable sheet, for your own plans and for public share links.
import { $, html, render, show } from "../lib/dom.js";
import { currentUser, demoMode, getSharedPlan, isMember, savePlan } from "../services/store.js";
import { planSheet } from "./plan-sheet.js";

const APP_TITLE = document.title;
const body = $("#sheet-body");

export const shareUrl = token => `${location.origin}${location.pathname}?share=${token}`;

export function initSheetView() {
  $("#sheet-close").onclick = () => {
    toggle(false);
    document.title = APP_TITLE;
  };
  $("#sheet-print").onclick = () => window.print();
}

function toggle(open) {
  show($("#sheet-view"), open);
  document.body.classList.toggle("sheet-open", open);
}

export function showSheet(plan) {
  render(planSheet(plan, { url: plan.share_token ? shareUrl(plan.share_token) : "" }), body);
  document.title = `${plan.name} · DPV plan`;
  toggle(true);
}

function showNotice(title, text) {
  render(html`<article class="sheet"><h1>${title}</h1><p class="muted">${text}</p></article>`, body);
  show($("#sheet-print"), false);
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
