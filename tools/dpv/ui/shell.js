// The frame around the panels: tabs and the short messages over the map.
import { $, $$, show } from "../../../shared/lib/dom.js";

const FLASH_MS = 3500;
const tabs = $$(".tab[data-tab]");
const openHandlers = {};

export function switchTab(name) {
  for (const tab of tabs) {
    const active = tab.dataset.tab === name;
    tab.classList.toggle("active", active);
    show($(`#tab-${tab.dataset.tab}`), active);
  }
  openHandlers[name]?.();
}

/** Runs handler each time a tab is opened. */
export const onTabOpen = (name, handler) => {
  openHandlers[name] = handler;
};

export function initTabs() {
  for (const tab of tabs) tab.onclick = () => switchTab(tab.dataset.tab);
}

let flashTimer;
export function flash(text) {
  const el = $("#flash");
  el.textContent = text;
  el.classList.add("show");
  clearTimeout(flashTimer);
  flashTimer = setTimeout(() => el.classList.remove("show"), FLASH_MS);
}
