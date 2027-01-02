export { html, svg, render, nothing, live } from "../vendor/lit-html.js";

export const $ = (selector, root = document) => root.querySelector(selector);
export const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
export const show = (el, on = true) => el.classList.toggle("hidden", !on);

/** Fills a .msg line. kind: "" (error), "ok", "muted" or "note". */
export function setMessage(el, text, kind = "") {
  el.textContent = text;
  el.className = `msg ${kind}`.trim();
}

/** A text-only element. Leaflet treats plain strings as HTML, and place names can come from other people. */
export function textElement(text) {
  const el = document.createElement("span");
  el.textContent = text;
  return el;
}
