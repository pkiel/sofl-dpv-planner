// Supabase Edge Function entry for the nightly dive-window emails.
// Built into supabase/functions/dive-alerts/index.ts by `npm run build:alerts` (one file, so it can be pasted into the dashboard).
//
// Secrets stay in Supabase: Edge Functions -> Secrets holds RESEND_API_KEY (optional overrides: MAIL_FROM, SITE_URL).
// Supabase itself provides SUPABASE_URL and the project's secret key to the function; nothing secret is in the repo.
//
// Who can call it:
//   - Anyone (the nightly pg_cron job calls it with no key): it only does the normal nightly run,
//     which does nothing outside 00:00-04:59 Florida time and checks each diver at most once a night.
//   - Callers presenting the project's secret key (the dashboard's Test button, or curl with the key) may also pass
//     { "dry_run": true, "force": true, "only_email": "you@example.com" } to test.
import { runAlerts } from "./core.js";

const env = k => Deno.env.get(k) || "";

function secretKeys() {
  const keys = [];
  try { keys.push(...Object.values(JSON.parse(env("SUPABASE_SECRET_KEYS") || "{}"))); } catch { /* not set */ }
  if (env("SUPABASE_SECRET_KEY")) keys.push(env("SUPABASE_SECRET_KEY"));
  if (env("SUPABASE_SERVICE_ROLE_KEY")) keys.push(env("SUPABASE_SERVICE_ROLE_KEY"));
  return keys.filter(k => typeof k === "string" && k);
}

async function sendWithResend({ to, subject, text, html }) {
  const res = await fetch(env("RESEND_API_URL") || "https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${env("RESEND_API_KEY")}`, "Content-Type": "application/json" },
    body: JSON.stringify({ from: env("MAIL_FROM") || "Dive Planner <alerts@patrickmkiel.com>", to: [to], subject, text, html })
  });
  if (!res.ok) throw new Error(`Resend ${res.status}: ${await res.text()}`);
}

Deno.serve(async req => {
  const keys = secretKeys();
  if (!keys.length) return Response.json({ error: "The function can't see the project's secret key." }, { status: 500 });
  const given = req.headers.get("apikey") || (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
  const admin = !!given && keys.includes(given);

  let body = {};
  try { body = await req.json(); } catch { /* empty body from cron */ }
  const test = admin ? body : {};
  const dry = !!test.dry_run;
  if (!dry && !env("RESEND_API_KEY")) return Response.json({ error: "Add RESEND_API_KEY under Edge Functions -> Secrets." }, { status: 500 });

  try {
    const out = await runAlerts({
      supabaseUrl: env("SUPABASE_URL"), dbKey: keys[0], send: sendWithResend, siteUrl: env("SITE_URL"),
      dry, force: !!test.force, onlyEmail: test.only_email || ""
    });
    // Only key holders see the log (it holds divers' email addresses).
    return Response.json(admin ? out : { ok: true, sent: out.sent, failed: out.failed });
  } catch (err) {
    return Response.json({ error: admin ? err.message : "failed" }, { status: 500 });
  }
});
