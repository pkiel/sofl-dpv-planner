// Supabase Edge Function entry for the nightly dive-window emails.
// Built into supabase/functions/dive-alerts/index.ts by `npm run build:alerts` (one file, so it can be
// pasted into the dashboard).
//
// Secrets stay in Supabase: Edge Functions -> Secrets holds RESEND_API_KEY (optional overrides: MAIL_FROM, SITE_URL).
// Supabase itself provides SUPABASE_URL and the project's secret key to the function; nothing secret is in the repo.
//
// Who can call it:
//   - Anyone (the nightly pg_cron job calls it with no key): it only does the normal nightly run,
//     which does nothing outside 00:00-04:59 Florida time and checks each diver at most once a night.
//   - Callers presenting the project's secret key (the dashboard's Test button, or curl with the key) may also
//     pass { "dry_run": true, "force": true, "only_email": "you@example.com" } to test.
import { runAlerts } from "./core.js";

const env = name => Deno.env.get(name) || "";

function secretKeys() {
  let named = [];
  try {
    named = Object.values(JSON.parse(env("SUPABASE_SECRET_KEYS") || "{}"));
  } catch {
    // Not set, or not JSON: the single-key variables below still work.
  }
  return [...named, env("SUPABASE_SECRET_KEY"), env("SUPABASE_SERVICE_ROLE_KEY")].filter(
    key => key && typeof key === "string"
  );
}

async function sendWithResend({ to, subject, text, html }) {
  const from = env("MAIL_FROM") || "Kiel Dive Tools <alerts@patrickmkiel.com>";
  const res = await fetch(env("RESEND_API_URL") || "https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${env("RESEND_API_KEY")}`, "Content-Type": "application/json" },
    body: JSON.stringify({ from, to: [to], subject, text, html })
  });
  if (!res.ok) throw new Error(`Resend ${res.status}: ${await res.text()}`);
}

const fail = error => Response.json({ error }, { status: 500 });

Deno.serve(async req => {
  const keys = secretKeys();
  if (!keys.length) return fail("The function can't see the project's secret key.");
  const given = req.headers.get("apikey") || (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
  const isAdmin = keys.includes(given);

  const body = await req.json().catch(() => ({})); // the cron job sends no body
  const options = isAdmin ? body : {};
  const dry = !!options.dry_run;
  if (!dry && !env("RESEND_API_KEY")) return fail("Add RESEND_API_KEY under Edge Functions -> Secrets.");

  try {
    const result = await runAlerts({
      supabaseUrl: env("SUPABASE_URL"),
      dbKey: keys[0],
      send: sendWithResend,
      siteUrl: env("SITE_URL"),
      dry,
      force: !!options.force,
      onlyEmail: options.only_email || ""
    });
    // Only key holders see the log (it holds divers' email addresses).
    return Response.json(isAdmin ? result : { ok: true, sent: result.sent, failed: result.failed });
  } catch (err) {
    return fail(isAdmin ? err.message : "failed");
  }
});
