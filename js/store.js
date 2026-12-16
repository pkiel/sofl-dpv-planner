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

export async function listPlans() {
  if (demoMode) return lsRead().sort((a, b) => b.created_at.localeCompare(a.created_at));
  const { data, error } = await sb.from("dive_plans").select("*").order("created_at", { ascending: false });
  if (error) throw error;
  return data;
}

export async function savePlan(plan) {
  if (demoMode) {
    const all = lsRead();
    all.push({ ...plan, id: crypto.randomUUID(), created_at: new Date().toISOString() });
    lsWrite(all);
    return;
  }
  const { error } = await sb.from("dive_plans").insert(plan);
  if (error) throw error;
}

export async function deletePlan(id) {
  if (demoMode) { lsWrite(lsRead().filter(p => p.id !== id)); return; }
  const { error } = await sb.from("dive_plans").delete().eq("id", id);
  if (error) throw error;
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
