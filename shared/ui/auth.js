// Signing in, signing up with an invite, and password resets, over the login scene.
import { $, $$, setMessage, show } from "../lib/dom.js";
import * as store from "../services/store.js";
import { DIVER_SVG, drawSeafloor, playExit } from "./login-scene.js";

const PANES = ["signin", "signup", "forgot", "setpw", "redeem"];
const scene = $("#auth-view");
const message = $("#auth-msg");

// Read these at load: Supabase clears the hash once it has signed the visitor in.
let linkType = new URLSearchParams(location.hash.slice(1)).get("type");
const invite = new URLSearchParams(location.search).get("invite") || "";

let onReady; // opens the tools, once
let started = false;

/** Shows the login scene until someone is signed in, then calls start(user) once. */
export async function signInThen(start) {
  onReady = start;
  wireForms();
  if (store.demoMode) {
    show($("#demo-banner"));
    show($("#btn-signout"), false);
    return openSite(await store.currentUser());
  }
  store.onAuthChange((event, user) => {
    if (event === "PASSWORD_RECOVERY") return showPane("setpw");
    if (event === "SIGNED_OUT") return started ? location.reload() : showPane("signin");
    if (!user || !["SIGNED_IN", "INITIAL_SESSION"].includes(event)) return;
    // Links from invite and reset emails sign you in, but you still have to choose a password.
    if (["invite", "recovery"].includes(linkType)) return showPane("setpw");
    if (!started) enterIfMember(user);
  });
  if (!(await store.currentUser())) showPane(invite ? "signup" : "signin");
}

/** Google accounts can sign in without an invite, so they redeem one before getting any further. */
async function enterIfMember(user) {
  try {
    if (await store.isMember()) return openSite(user);
    showPane("redeem");
    $("#redeem-email").textContent = user.email;
  } catch (err) {
    showPane("signin");
    setMessage(message, err.message);
  }
}

async function openSite(user) {
  if (started) return;
  started = true;
  if (!scene.classList.contains("hidden")) await playExit(scene);
  document.body.classList.remove("auth-mode");
  show(scene, false);
  show($("#app-view"));
  show($("#user-box"));
  show($("#tools"));
  $("#user-email").textContent = user.user_metadata?.display_name || user.email;
  onReady(user);
}

// ---------- The scene ----------
function showPane(pane) {
  document.body.classList.add("auth-mode");
  show($("#app-view"), false);
  show($("#user-box"), false);
  show(scene);
  if (!$("#diver").firstChild) drawScene();
  switchPane(pane);
}

function switchPane(pane) {
  for (const name of PANES) show($(`#auth-${name}`), name === pane);
  setMessage(message, "");
}

function drawScene() {
  $("#diver").innerHTML = DIVER_SVG;
  const canvas = $("#seafloor");
  drawSeafloor(canvas);
  let timer;
  addEventListener("resize", () => {
    clearTimeout(timer);
    timer = setTimeout(() => drawSeafloor(canvas), 200);
  });
}

// ---------- Forms ----------
/** Runs action with the form's fields, showing any error under it. */
function onSubmit(formName, action) {
  $(`#form-${formName}`).onsubmit = async e => {
    e.preventDefault();
    try {
      await action(Object.fromEntries(new FormData(e.target)));
    } catch (err) {
      setMessage(message, err.message);
    }
  };
}

function onLink(selector, action) {
  $(selector).onclick = e => {
    e.preventDefault();
    action();
  };
}

/** Drops the invite or reset details from the address once they've been used. */
const cleanUrl = () => history.replaceState(null, "", location.pathname);

function wireForms() {
  onLink("#foot-forgot", () => switchPane("forgot"));
  onLink("#foot-invite", () => switchPane("signup"));
  onLink("#link-back", () => switchPane("signin"));
  onLink("#link-to-signin", () => switchPane("signin"));
  onLink("#link-redeem-signout", store.signOut);
  $("#btn-signout").onclick = store.signOut;

  onSubmit("signin", ({ email, password }) => store.signIn(email, password));
  onSubmit("signup", async fields => {
    const { session } = await store.signUp(fields);
    if (!session) setMessage(message, "Check your email to confirm your account, then sign in.", "ok");
  });
  onSubmit("forgot", async ({ email }) => {
    await store.sendReset(email);
    setMessage(message, "If that email has an account, a reset link is on its way.", "ok");
  });
  onSubmit("setpw", async ({ password }) => {
    await store.setPassword(password);
    linkType = null;
    cleanUrl();
    enterIfMember(await store.currentUser());
  });
  onSubmit("redeem", async fields => {
    await store.redeemInvite(fields.invite);
    cleanUrl();
    openSite(await store.currentUser());
  });

  const signupInvite = $("#form-signup [name=invite]");
  signupInvite.value = $("#form-redeem [name=invite]").value = invite;
  for (const button of $$("[data-google]")) {
    button.onclick = () =>
      store.signInWithGoogle(signupInvite.value.trim()).catch(err => setMessage(message, err.message));
  }
}
