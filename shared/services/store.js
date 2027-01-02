// Accounts and saved data. Uses Supabase when configured, otherwise this browser's storage (demo mode).
import { SUPABASE_URL, SUPABASE_ANON_KEY } from "../config.js";
import { readLocal, writeLocal } from "../lib/storage.js";

export const demoMode = !SUPABASE_URL || !SUPABASE_ANON_KEY;
let supabase = null;

export async function initStore() {
  if (demoMode) return;
  const { createClient } = await import("../vendor/supabase.js");
  supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
}

const BAD_INVITE = "That invite code is invalid, expired or used up. Ask Patrick for a new link.";
const FRIENDLY_ERRORS = [
  [/database error saving new user/i, BAD_INVITE],
  [/invalid login credentials/i, "Wrong email or password."],
  [
    /permission denied|does not exist|could not find the (function|table)/i,
    "The database needs the latest setup. Re-run supabase/schema.sql in the Supabase SQL Editor."
  ]
];
/** Awaits a Supabase call and returns its data, turning a returned error into a thrown, readable one. */
async function run(call) {
  const { data, error } = await call;
  if (!error) return data;
  const message = error.message || String(error);
  throw new Error(FRIENDLY_ERRORS.find(([pattern]) => pattern.test(message))?.[1] ?? message);
}

const now = () => new Date().toISOString();
const pageUrl = () => location.origin + location.pathname;

// ---------- Accounts ----------
export async function currentUser() {
  if (demoMode) return { email: "demo mode", demo: true };
  const { data } = await supabase.auth.getSession();
  return data.session?.user ?? null;
}
const userId = async () => (await currentUser())?.id;

export function onAuthChange(callback) {
  supabase.auth.onAuthStateChange((event, session) => callback(event, session?.user ?? null));
}

export const signIn = (email, password) => run(supabase.auth.signInWithPassword({ email, password }));

export const signUp = ({ email, password, name, invite }) =>
  run(
    supabase.auth.signUp({
      email,
      password,
      options: { data: { invite_code: invite.trim(), display_name: name }, emailRedirectTo: pageUrl() }
    })
  );

export const signInWithGoogle = invite =>
  run(
    supabase.auth.signInWithOAuth({
      provider: "google",
      options: { redirectTo: pageUrl() + (invite ? `?invite=${encodeURIComponent(invite)}` : "") }
    })
  );

export const signOut = async () => demoMode || supabase.auth.signOut();
export const sendReset = email => run(supabase.auth.resetPasswordForEmail(email, { redirectTo: pageUrl() }));
export const setPassword = password => run(supabase.auth.updateUser({ password }));

export const isMember = async () => demoMode || (await run(supabase.rpc("is_member"))) === true;

export async function redeemInvite(code) {
  if (!(await run(supabase.rpc("redeem_invite", { c: code.trim() })))) throw new Error(BAD_INVITE);
}

// ---------- Plans ----------
const LOCAL_PLANS = "dpv_plans_v1";
const localPlans = () => readLocal(LOCAL_PLANS, []);

/** Your plans plus plans buddies shared with you. Shared ones carry shared: true and owner_name. */
export async function listPlans() {
  const savedAt = p => p.updated_at || p.created_at;
  if (demoMode) return localPlans().sort((a, b) => savedAt(b).localeCompare(savedAt(a)));
  const [me, plans] = await Promise.all([
    userId(),
    run(supabase.from("dive_plans").select("*").order("created_at", { ascending: false }))
  ]);
  const shared = plans.filter(p => p.user_id !== me);
  if (shared.length) {
    const { data } = await supabase.rpc("plan_owner_names", { pids: shared.map(p => p.id) });
    const owners = new Map(data?.map(o => [o.plan_id, o.name]));
    for (const p of shared) Object.assign(p, { shared: true, owner_name: owners.get(p.id) || "a buddy" });
  }
  return plans;
}

/** Inserts a new plan, or updates it when id is given. Returns the saved plan's id. */
export async function savePlan(plan, id = null) {
  if (demoMode) return saveLocalPlan(plan, id);
  if (!id) return (await run(supabase.from("dive_plans").insert(plan).select("id").single())).id;
  const changed = await run(
    supabase
      .from("dive_plans")
      .update({ ...plan, updated_at: now() })
      .eq("id", id)
      .select("id")
  );
  // Row Level Security turns a blocked update into "0 rows changed" with no error, so check.
  if (!changed.length) {
    throw new Error("That plan couldn't be updated (it may belong to someone else). Use Save as new.");
  }
  return id;
}

function saveLocalPlan(plan, id) {
  const plans = localPlans();
  const existing = plans.find(p => p.id === id);
  if (existing) Object.assign(existing, plan, { updated_at: now() });
  else plans.push({ ...plan, id: (id = crypto.randomUUID()), created_at: now(), updated_at: now() });
  writeLocal(LOCAL_PLANS, plans);
  return id;
}

export async function deletePlan(id) {
  if (demoMode)
    writeLocal(
      LOCAL_PLANS,
      localPlans().filter(p => p.id !== id)
    );
  else await run(supabase.from("dive_plans").delete().eq("id", id));
}

// ---------- Sharing ----------
/** Returns "shared", "self", "no_account" or "not_yours". */
export const shareWithBuddy = (planId, email) =>
  run(supabase.rpc("share_plan", { pid: planId, buddy_email: email.trim() }));

export const planBuddies = async planId => (await run(supabase.rpc("plan_buddies", { pid: planId }))) || [];

export const unshareWithBuddy = (planId, buddyId) =>
  run(supabase.from("plan_shares").delete().eq("plan_id", planId).eq("shared_with", buddyId));

/** Removes a plan someone shared with you from your list; theirs stays. */
export const leaveSharedPlan = async planId => unshareWithBuddy(planId, await userId());

/** Turns the public link on (returns its token) or off (returns null). */
export async function setShareLink(planId, on) {
  const token = on ? crypto.randomUUID() : null;
  await run(supabase.from("dive_plans").update({ share_token: token }).eq("id", planId));
  return token;
}

export async function getSharedPlan(token) {
  if (demoMode) return localPlans().find(p => p.id === token) || null;
  return run(supabase.rpc("get_shared_plan", { token }));
}

// ---------- One row per diver: gear defaults and email alerts ----------
const LOCAL_SETTINGS = "dpv_settings_v1";
const LOCAL_ALERTS = "dpv_alerts_v1";
const ALERT_FIELDS = [
  "enabled",
  "email",
  "sites",
  "plan_ids",
  "min_level",
  "earliest_hour",
  "latest_hour",
  "min_hours",
  "dive_days",
  "daily",
  "only_new",
  "weekly",
  "weekly_day"
];

const saveOwnRow = async (table, values) =>
  run(supabase.from(table).upsert({ ...values, user_id: await userId(), updated_at: now() }));

export async function loadSettings() {
  if (demoMode) return readLocal(LOCAL_SETTINGS);
  return (await run(supabase.from("user_settings").select("settings").maybeSingle()))?.settings || null;
}

/** Saves some of the settings. Each tool has its own keys, so the other tools' settings stay as they are. */
export async function saveSettings(changes) {
  const settings = { ...(await loadSettings()), ...changes };
  if (demoMode) writeLocal(LOCAL_SETTINGS, settings);
  else await saveOwnRow("user_settings", { settings });
}

export async function loadAlerts() {
  if (demoMode) return readLocal(LOCAL_ALERTS);
  return run(supabase.from("forecast_alerts").select(ALERT_FIELDS.join(",")).maybeSingle());
}

export async function saveAlerts(prefs) {
  const row = Object.fromEntries(ALERT_FIELDS.map(field => [field, prefs[field]]));
  if (demoMode) writeLocal(LOCAL_ALERTS, row);
  else await saveOwnRow("forecast_alerts", row);
}

// ---------- Crew parking spots, shared with every member ----------
const LOCAL_SPOTS = "dpv_parking_spots_v1";
const SPOT_RADIUS_DEG = 0.03; // about 2 miles

export async function listSpots(lat, lon) {
  if (demoMode) return readLocal(LOCAL_SPOTS, []).map(s => ({ ...s, mine: true }));
  const [me, spots] = await Promise.all([
    userId(),
    run(
      supabase
        .from("parking_spots")
        .select("id,user_id,lat,lon,name,notes")
        .gte("lat", lat - SPOT_RADIUS_DEG)
        .lte("lat", lat + SPOT_RADIUS_DEG)
        .gte("lon", lon - SPOT_RADIUS_DEG)
        .lte("lon", lon + SPOT_RADIUS_DEG)
        .limit(200)
    )
  ]);
  return spots.map(s => ({ ...s, mine: s.user_id === me }));
}

export async function addSpot({ lat, lon, name }) {
  if (demoMode) writeLocal(LOCAL_SPOTS, [...readLocal(LOCAL_SPOTS, []), { id: crypto.randomUUID(), lat, lon, name }]);
  else await run(supabase.from("parking_spots").insert({ lat, lon, name }));
}

export async function deleteSpot(id) {
  if (demoMode)
    writeLocal(
      LOCAL_SPOTS,
      readLocal(LOCAL_SPOTS, []).filter(s => s.id !== id)
    );
  else await run(supabase.from("parking_spots").delete().eq("id", id));
}

// ---------- Locations saved from the map, shared with every member ----------
const LOCAL_PLACES = "dpv_saved_places_v1";

const placeFromRow = ({ id, user_id, kind, name, lat, lon, depth_ft, relief_ft, material, since, notes }, me) => ({
  ...{ id, kind, name, lat, lon, material },
  depthFt: depth_ft,
  reliefFt: relief_ft,
  deployed: since,
  description: notes,
  type: "",
  source: user_id === me ? "saved by you" : "saved by a member",
  saved: true,
  mine: user_id === me
});
const placeToRow = ({ kind, name, lat, lon, depthFt, reliefFt, material, deployed, description }) => ({
  ...{ kind, name, lat, lon, material },
  depth_ft: depthFt,
  relief_ft: reliefFt,
  since: deployed,
  notes: description
});

export async function listSavedPlaces() {
  if (demoMode) return readLocal(LOCAL_PLACES, []).map(row => placeFromRow(row));
  const [me, rows] = await Promise.all([userId(), run(supabase.from("saved_places").select("*"))]);
  return rows.map(row => placeFromRow(row, me));
}

/** Inserts a location, or updates it when it has an id. Returns it as saved. */
export async function saveSavedPlace({ id, ...place }) {
  const row = placeToRow(place);
  if (demoMode) {
    const local = { ...row, id: id ?? crypto.randomUUID() };
    writeLocal(LOCAL_PLACES, [...readLocal(LOCAL_PLACES, []).filter(r => r.id !== local.id), local]);
    return placeFromRow(local);
  }
  const table = supabase.from("saved_places");
  const call = id ? table.update({ ...row, updated_at: now() }).eq("id", id) : table.insert(row);
  return placeFromRow(await run(call.select().single()), await userId());
}

export async function deleteSavedPlace(id) {
  if (demoMode)
    writeLocal(
      LOCAL_PLACES,
      readLocal(LOCAL_PLACES, []).filter(r => r.id !== id)
    );
  else await run(supabase.from("saved_places").delete().eq("id", id));
}
