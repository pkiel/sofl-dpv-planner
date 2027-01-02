// The waffle menu in the header, and switching between tools. A tool keeps its state while another one is open.
import { TOOLS, toolFor, toolUrl } from "../core/tools.js";
import { $, html, render, show, svg } from "../lib/dom.js";

const SITE_NAME = "Kiel Dive Tools";
const wrap = $("#tools");
const button = $("#btn-tools");
const menu = $("#tool-menu");
const started = new Set();

let user;
let current = null;
let wanted = null; // the tool asked for last, in case an earlier one is still loading

/** Opens the tool in the address and turns the menu on. */
export function startTools(signedInUser) {
  user = signedInUser;
  button.onclick = () => toggleMenu(menu.classList.contains("hidden"));
  document.addEventListener("pointerdown", e => wrap.contains(e.target) || toggleMenu(false));
  wrap.addEventListener("focusout", e => e.relatedTarget && !wrap.contains(e.relatedTarget) && toggleMenu(false));
  wrap.addEventListener("keydown", e => {
    if (e.key !== "Escape" || menu.classList.contains("hidden")) return;
    toggleMenu(false);
    button.focus();
  });
  addEventListener("popstate", () => openTool(toolFor(location.search)));
  return openTool(toolFor(location.search));
}

function toggleMenu(open) {
  show(menu, open);
  button.setAttribute("aria-expanded", open);
}

/** Shows a tool, starting it the first time. Returns false if it couldn't be loaded. */
async function openTool(tool) {
  wanted = tool;
  if (tool === current) return true;
  let module;
  try {
    module = await tool.load();
  } catch (err) {
    console.error(err);
    alert(`${tool.name} didn't load. Check your connection and try again.`);
    return false;
  }
  if (tool !== wanted) return false;

  current = tool;
  for (const { id } of TOOLS) show($(`#tool-${id}`), id === tool.id);
  $("#tool-name").textContent = tool.name;
  document.title = `${tool.name} · ${SITE_NAME}`;
  render(TOOLS.map(menuItem), menu);
  if (!started.has(tool)) {
    started.add(tool);
    module.start(user);
  } else {
    dispatchEvent(new Event("resize")); // the window may have changed size while this tool was hidden
  }
  return true;
}

const menuItem = tool => html`
  <a href=${toolUrl(tool)} aria-current=${tool === current ? "page" : "false"} @click=${e => choose(e, tool)}>
    <svg viewBox="0 0 24 24" aria-hidden="true">${svg`<path d=${tool.icon} />`}</svg>
    <span><strong>${tool.name}</strong><span class="muted small">${tool.description}</span></span>
  </a>`;

async function choose(e, tool) {
  if (e.metaKey || e.ctrlKey || e.shiftKey) return; // a new tab or window, as with any link
  e.preventDefault();
  toggleMenu(false);
  if (tool !== current && (await openTool(tool))) history.pushState(null, "", toolUrl(tool, location.pathname));
}
