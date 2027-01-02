// Sharing a saved plan: with a buddy's account, by public link, or as a PDF.
import { $, html, render, setMessage } from "../../../shared/lib/dom.js";
import {
  demoMode,
  planBuddies,
  setShareLink,
  shareWithBuddy,
  unshareWithBuddy
} from "../../../shared/services/store.js";
import { shareUrl } from "./sheet-view.js";

const dialog = $("#share-dialog");
const form = $("#share-form");
const message = $("#share-msg");

// What the server answers when you share with an email address.
const ANSWERS = {
  shared: `Shared. It's in their Saved tab under "Shared with me".`,
  self: "That's your own email.",
  no_account: "No member has that email. Invite them first, or send them a link below.",
  not_yours: "You can only share your own plans."
};

/** onPrint opens the printable sheet; onChange runs when the link is turned on or off. */
export function openShare(plan, { onPrint, onChange }) {
  $("#share-name").textContent = plan.name;
  $("#share-pdf").onclick = () => {
    dialog.close();
    onPrint();
  };
  form.reset();
  form.classList.toggle("hidden", demoMode);
  form.onsubmit = e => {
    e.preventDefault();
    share(plan);
  };
  setMessage(message, demoMode ? "Sharing needs accounts, which are off in demo mode. You can still save a PDF." : "");
  if (!demoMode) {
    render("", $("#share-buddies"));
    renderBuddies(plan);
    renderLink(plan, onChange);
  }
  dialog.showModal();
}

async function share(plan) {
  try {
    const answer = await shareWithBuddy(plan.id, form.email.value);
    const shared = answer === "shared";
    setMessage(message, ANSWERS[answer] || String(answer), shared ? "ok" : "");
    if (!shared) return;
    form.reset();
    renderBuddies(plan);
  } catch (err) {
    setMessage(message, err.message);
  }
}

async function renderBuddies(plan) {
  const row = buddy => {
    const stop = () =>
      unshareWithBuddy(plan.id, buddy.user_id)
        .then(() => renderBuddies(plan))
        .catch(err => setMessage(message, err.message));
    return html`
      <li>
        <span><strong>${buddy.name}</strong> <span class="muted small">${buddy.email}</span></span>
        <button class="btn small ghost" @click=${stop}>Stop sharing</button>
      </li>`;
  };
  const rows = await planBuddies(plan.id).then(
    buddies => buddies.map(row),
    err => html`<li class="msg">${err.message}</li>`
  );
  render(rows, $("#share-buddies"));
}

function renderLink(plan, onChange) {
  const turn = async on => {
    try {
      plan.share_token = await setShareLink(plan.id, on);
      renderLink(plan, onChange);
      onChange();
    } catch (err) {
      setMessage(message, err.message);
    }
  };
  const copy = async ({ target }) => {
    await navigator.clipboard?.writeText(shareUrl(plan.share_token));
    target.textContent = "Copied";
  };
  render(
    plan.share_token
      ? html`
          <input readonly .value=${shareUrl(plan.share_token)} @click=${e => e.target.select()}>
          <button class="btn small" @click=${copy}>Copy</button>
          <button class="btn small ghost" @click=${() => turn(false)}>Turn off</button>`
      : html`<button class="btn small ghost" @click=${() => turn(true)}>Create link</button>`,
    $("#share-link")
  );
}
