// Auth and saved plans. Uses Supabase when configured, otherwise localStorage (demo mode).
import { SUPABASE_URL, SUPABASE_ANON_KEY } from "./config.js";

export const demoMode = !SUPABASE_URL || !SUPABASE_ANON_KEY;
let sb = null;

export async function initStore() {
  if (demoMode) return null;
  const { createClient } = await import("https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm");
  sb = createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
  return sb;
}

export async function currentUser() {
  if (demoMode) return { email: "demo mode", demo: true };
  const { data } = await sb.auth.getSession();
  return data.session?.user ?? null;
}

export function onAuthChange(cb) {
  if (demoMode) return;
  sb.auth.onAuthStateChange((event, session) => cb(event, session?.user ?? null));
}

function friendly(error) {
  const m = error?.message || String(error);
  if (/database error saving new user/i.test(m)) return "That invite code is invalid, expired or used up. Ask Patrick for a new link.";
  if (/invalid login credentials/i.test(m)) return "Wrong email or password.";
  return m;
}

export async function signIn(email, password) {
  const { error } = await sb.auth.signInWithPassword({ email, password });
  if (error) throw new Error(friendly(error));
}

export async function signUp(email, password, displayName, inviteCode) {
  const { data, error } = await sb.auth.signUp({
    email, password,
    options: {
      data: { invite_code: inviteCode, display_name: displayName },
      emailRedirectTo: location.origin + location.pathname
    }
  });
  if (error) throw new Error(friendly(error));
  return data;
}

export async function signOut() { if (!demoMode) await sb.auth.signOut(); }

export async function sendReset(email) {
  const { error } = await sb.auth.resetPasswordForEmail(email, { redirectTo: location.origin + location.pathname });
  if (error) throw new Error(friendly(error));
}

export async function setPassword(password) {
  const { error } = await sb.auth.updateUser({ password });
  if (error) throw new Error(friendly(error));
}

// ---- Plans ----
const LS_KEY = "dpv_plans_v1";
const lsRead = () => JSON.parse(localStorage.getItem(LS_KEY) || "[]");
const lsWrite = v => localStorage.setItem(LS_KEY, JSON.stringify(v));

// Your plans plus plans buddies shared with you. Shared ones carry shared: true and owner_name.
export async function listPlans() {
  if (demoMode) return lsRead().sort((a, b) => (b.updated_at || b.created_at).localeCompare(a.updated_at || a.created_at));
  const me = (await currentUser())?.id;
  const { data, error } = await sb.from("dive_plans").select("*").order("created_at", { ascending: false });
  if (error) throw new Error(friendlyDb(error));
  const shared = data.filter(p => p.user_id !== me);
  if (shared.length) {
    const { data: names } = await sb.rpc("plan_owner_names", { pids: shared.map(p => p.id) });
    const byId = Object.fromEntries((names || []).map(n => [n.plan_id, n.name]));
    for (const p of shared) { p.shared = true; p.owner_name = byId[p.id] || "a buddy"; }
  }
  return data;
}

// Inserts a new plan, or updates it when id is given. Returns the saved plan's id.
export async function savePlan(plan, id = null) {
  const now = new Date().toISOString();
  if (demoMode) {
    const all = lsRead();
    const i = id ? all.findIndex(p => p.id === id) : -1;
    if (i >= 0) { all[i] = { ...all[i], ...plan, updated_at: now }; lsWrite(all); return id; }
    const row = { ...plan, id: crypto.randomUUID(), created_at: now, updated_at: now };
    all.push(row); lsWrite(all);
    return row.id;
  }
  if (id) {
    const { data, error } = await sb.from("dive_plans").update({ ...plan, updated_at: now }).eq("id", id).select("id");
    if (error) throw new Error(friendlyDb(error));
    // Row Level Security turns a blocked update into "0 rows changed" with no error, so check.
    if (!data?.length) throw new Error("That plan couldn't be updated (it may belong to someone else). Use Save as new.");
    return id;
  }
  const { data, error } = await sb.from("dive_plans").insert(plan).select("id").single();
  if (error) throw new Error(friendlyDb(error));
  return data.id;
}

export async function deletePlan(id) {
  if (demoMode) { lsWrite(lsRead().filter(p => p.id !== id)); return; }
  const { error } = await sb.from("dive_plans").delete().eq("id", id);
  if (error) throw new Error(friendlyDb(error));
}

// Removes a plan someone shared with you from your list (their copy stays).
export async function leaveSharedPlan(id) {
  const me = (await currentUser())?.id;
  const { error } = await sb.from("plan_shares").delete().eq("plan_id", id).eq("shared_with", me);
  if (error) throw new Error(friendlyDb(error));
}

function friendlyDb(error) {
  const m = error?.message || String(error);
  if (/permission denied|does not exist|could not find the (function|table)/i.test(m))
    return "The database needs the latest setup. Re-run supabase/schema.sql in the Supabase SQL Editor.";
  return m;
}

// ---- Sharing ----
export async function shareWithBuddy(planId, email) {
  const { data, error } = await sb.rpc("share_plan", { pid: planId, buddy_email: email.trim() });
  if (error) throw new Error(friendlyDb(error));
  return data; // 'shared' | 'self' | 'no_account' | 'not_yours'
}

export async function planBuddies(planId) {
  const { data, error } = await sb.rpc("plan_buddies", { pid: planId });
  if (error) throw new Error(friendlyDb(error));
  return data || [];
}

export async function unshareWithBuddy(planId, userId) {
  const { error } = await sb.from("plan_shares").delete().eq("plan_id", planId).eq("shared_with", userId);
  if (error) throw new Error(friendlyDb(error));
}

// Turns the public link on (returns its token) or off (returns null).
export async function setShareLink(planId, on) {
  const token = on ? crypto.randomUUID() : null;
  const { error } = await sb.from("dive_plans").update({ share_token: token }).eq("id", planId);
  if (error) throw new Error(friendlyDb(error));
  return token;
}

export async function getSharedPlan(token) {
  if (demoMode) return lsRead().find(p => p.id === token) || null;
  const { data, error } = await sb.rpc("get_shared_plan", { token });
  if (error) throw new Error(friendlyDb(error));
  return data;
}

// ---- Your default settings (gear, scooter, gases, deco) ----
const LS_SETTINGS = "dpv_settings_v1";
export async function loadSettings() {
  if (demoMode) return JSON.parse(localStorage.getItem(LS_SETTINGS) || "null");
  const { data, error } = await sb.from("user_settings").select("settings").maybeSingle();
  if (error) throw new Error(friendlyDb(error));
  return data?.settings || null;
}

export async function saveSettings(settings) {
  if (demoMode) { localStorage.setItem(LS_SETTINGS, JSON.stringify(settings)); return; }
  const me = (await currentUser())?.id;
  const { error } = await sb.from("user_settings").upsert({ user_id: me, settings, updated_at: new Date().toISOString() });
  if (error) throw new Error(friendlyDb(error));
}

// ---- Google sign-in and membership ----
export async function signInWithGoogle(inviteCode) {
  const back = location.origin + location.pathname + (inviteCode ? `?invite=${encodeURIComponent(inviteCode)}` : "");
  const { error } = await sb.auth.signInWithOAuth({ provider: "google", options: { redirectTo: back } });
  if (error) throw new Error(friendly(error));
}

export async function isMember() {
  if (demoMode) return true;
  const { data, error } = await sb.rpc("is_member");
  if (error) throw error;
  return data === true;
}

export async function redeemInvite(code) {
  const { data, error } = await sb.rpc("redeem_invite", { c: code.trim() });
  if (error) throw new Error(friendly(error));
  if (!data) throw new Error("That invite code is invalid, expired or used up. Ask Patrick for a new link.");
}

// ---- Crew parking spots (shared with every member) ----
const LS_SPOTS = "dpv_parking_spots_v1";
const deg = 0.03; // about 2 miles

export async function listSpots(lat, lon) {
  if (demoMode) return JSON.parse(localStorage.getItem(LS_SPOTS) || "[]").map(s => ({ ...s, mine: true }));
  const me = (await currentUser())?.id;
  const { data, error } = await sb.from("parking_spots").select("id,user_id,lat,lon,name,notes")
    .gte("lat", lat - deg).lte("lat", lat + deg).gte("lon", lon - deg).lte("lon", lon + deg).limit(200);
  if (error) throw new Error(friendlyDb(error));
  return data.map(s => ({ ...s, mine: s.user_id === me }));
}

export async function addSpot({ lat, lon, name }) {
  if (demoMode) {
    const all = JSON.parse(localStorage.getItem(LS_SPOTS) || "[]");
    const spot = { id: crypto.randomUUID(), lat, lon, name };
    localStorage.setItem(LS_SPOTS, JSON.stringify([...all, spot]));
    return { ...spot, mine: true };
  }
  const { data, error } = await sb.from("parking_spots").insert({ lat, lon, name }).select("id,user_id,lat,lon,name").single();
  if (error) throw new Error(friendlyDb(error));
  return { ...data, mine: true };
}

export async function deleteSpot(id) {
  if (demoMode) {
    localStorage.setItem(LS_SPOTS, JSON.stringify(JSON.parse(localStorage.getItem(LS_SPOTS) || "[]").filter(s => s.id !== id)));
    return;
  }
  const { error } = await sb.from("parking_spots").delete().eq("id", id);
  if (error) throw new Error(friendlyDb(error));
}

// ---- Dive-window email alerts (one row per diver; the nightly job sends the emails) ----
const LS_ALERTS = "dpv_alerts_v1";
export const ALERT_FIELDS = ["enabled", "email", "sites", "plan_ids", "min_level", "earliest_hour", "latest_hour", "min_hours", "dive_days", "daily", "only_new", "weekly", "weekly_day"];

export async function loadAlerts() {
  if (demoMode) return JSON.parse(localStorage.getItem(LS_ALERTS) || "null");
  const { data, error } = await sb.from("forecast_alerts").select(ALERT_FIELDS.join(",")).maybeSingle();
  if (error) throw new Error(friendlyDb(error));
  return data;
}

export async function saveAlerts(prefs) {
  const row = Object.fromEntries(ALERT_FIELDS.map(k => [k, prefs[k]]));
  if (demoMode) { localStorage.setItem(LS_ALERTS, JSON.stringify(row)); return; }
  const me = (await currentUser())?.id;
  const { error } = await sb.from("forecast_alerts").upsert({ ...row, user_id: me, updated_at: new Date().toISOString() });
  if (error) throw new Error(friendlyDb(error));
}
