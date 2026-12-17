# SoFlo DPV Dive Planner

A free, static web app for planning scooter (DPV) beach dives in South Florida.

- **Conditions:** live NOAA tide predictions, Open-Meteo wind, seas, swell, water temperature and ocean current, NWS alerts, and a Good / Fair / Poor call for your entry time.
- **Dive plan:** shows what your route (or a planned distance out) needs in gas, battery and bailout, against what you carry. It doesn't cap the dive at a turn point and doesn't plan deco. It also shows how long a kick home would take if the scooter dies at the farthest point.
- **Gear and gas:** pick a common US cylinder (AL40, AL80, LP85, HP100, doubles such as 2x AL80 or 2x LP85) or enter a custom one. The reserve is min gas sized for the farthest point from shore: after a minute of problem solving at max depth you climb to 33 ft (2 ATA) and a buddy tows you to shore there at 100 ft/min while two divers breathe your gas at a stressed SAC of 0.75 cu ft/min each. The slow climb to the surface happens on the way in, so it isn't added. Rebreather divers switch the rig to CCR and the cylinder becomes bailout: bail out at max depth at the farthest point, climb to 33 ft (2 ATA), ride to shore.
- **Accounts:** email and password logins through Supabase. Sign-up only works with an invite link you share, or you add people yourself. Visitors do not need a Claude account.
- **Map and route:** satellite, street and ocean basemaps with the FWC Unified Florida Reef Tract Map (reef habitat), FWC artificial reefs and wrecks, NOAA NCEI bathymetry and OpenStreetMap parking. Draw waypoints from your entry to get a dive card with magnetic headings, scoot times at 100 ft/min, depths, bottom type and wrecks near the route.
- **Suggest a dive:** describe what you want to see (or tick boxes) and get beach sites and wrecks you can reach at your scoot speed. It's rule-based for now and built so an AI chat can be added later.
- **Getting there:** nearest public parking, Google Maps directions and Street View.
- **Saved plans:** each user's plans, routes included, are private to them.
- **Best days to dive:** the Conditions tab shows the next 7 days at your site, each day's best entry window (Good / Fair / Poor, held for at least 2 hours in daylight, high tide noted) and why. Click a day to load it.
- **Email alerts:** each diver picks sites, Good or Good-or-Fair, entry hours and dive days, then gets an email the night a window opens up in the next 7 days, a heads-up if one falls apart, and/or a weekly outlook.

Everything runs on free tiers: GitHub Pages (hosting), Supabase Free (logins and database), and keyless public data APIs.

With `js/config.js` left empty the site runs in **demo mode**: no login, plans saved in the browser only. That's handy for trying it before Supabase is set up.

## Setup (about 20 minutes)

### 1. Supabase (logins and saved plans)
1. Sign up at https://supabase.com and create a new project on the **Free** plan. Pick the US East region.
2. Open **SQL Editor → New query**, paste all of `supabase/schema.sql`, and click **Run**.
   It creates the plans table, the invite-code table, the rule that blocks sign-ups without a valid code, and a first code, `reef-crew`.
3. **Authentication → Sign In / Providers → Email**: keep Email enabled and **Confirm email** turned on.
4. **Authentication → URL Configuration**: set **Site URL** to your site address, for example `https://dive.patrickmkiel.com`, and add the same address under **Redirect URLs**.
5. **Project Settings → API**: copy the **Project URL** and the **anon / publishable key** into `js/config.js`. The anon key is meant to be public; row-level security keeps each user's data private.

### 2. GitHub Pages (hosting)
1. The code lives in `pkiel/sofl-dpv-planner`. GitHub Pages on a free account needs the repo to be public (Settings → General → Danger Zone → Change visibility). Nothing secret is in the code.
2. Repo **Settings → Pages**: Source = *Deploy from a branch*, Branch = `main`, folder = `/ (root)`.

### 3. Your domain
1. At your domain registrar, add a **CNAME** record: name `dive`, value `pkiel.github.io`.
2. Back in **Settings → Pages → Custom domain**, enter `dive.patrickmkiel.com`, save, and tick **Enforce HTTPS** once it's offered.

### 4. Google sign-in (optional)
Google users still need an invite code: after their first Google sign-in, the site asks for the code before they can use it.
1. In the [Google Cloud console](https://console.cloud.google.com/), create a project (any name, e.g. "Dive Planner").
2. Open **APIs & Services → OAuth consent screen** (also called Google Auth Platform). Choose **External**, fill in the app name and your email, and add `patrickmkiel.com` as an authorized domain. Under **Audience**, click **Publish app** so anyone can sign in, not only test users. The basic email and profile scopes don't need Google review.
3. Go to **Credentials → Create credentials → OAuth client ID**, type **Web application**.
   - Authorized JavaScript origins: `https://dive.patrickmkiel.com`
   - Authorized redirect URIs: `https://qzpuvwkfwxugrykwdpce.supabase.co/auth/v1/callback`
4. Copy the **Client ID** and **Client secret** into Supabase **Authentication → Sign In / Providers → Google**, turn it on, and save. The client secret goes only into Supabase, never into the site code.

### 5. Street View inside the page (optional)
Without a key, Street View opens in a new tab. To show it inside the page, create a **Maps Embed API** key in Google Cloud (the Embed API has no per-use charge, but Google requires a billing account on the project), restrict it to `https://dive.patrickmkiel.com/*`, and paste it into `GOOGLE_MAPS_EMBED_KEY` in `js/config.js`.

### 6. Dive-window email alerts (optional, free)
A GitHub Action (`.github/workflows/dive-alerts.yml`) runs just after midnight Florida time, checks every diver's sites with the same rules as the Conditions tab, and sends the emails from a Gmail account. Settings live in the `forecast_alerts` table (section 11 of `supabase/schema.sql`, so re-run that file once).

1. **Gmail app password.** On the Google account that will send the emails (2-Step Verification must be on), open https://myaccount.google.com/apppasswords, create one named "Dive alerts", and copy the 16 characters.
2. **Supabase secret key.** Supabase **Project Settings → API Keys**: copy a **secret** key (`sb_secret_…`), or the legacy `service_role` key. This key bypasses row-level security, so it only ever goes into GitHub secrets, never into the site code.
3. **GitHub secrets.** Repo **Settings → Secrets and variables → Actions → New repository secret**, add:
   - `SUPABASE_SERVICE_ROLE_KEY`: the key from step 2
   - `SMTP_USER`: the Gmail address
   - `SMTP_PASS`: the app password from step 1
   Optional **Variables** (same page, Variables tab): `MAIL_FROM` (e.g. `Dive Planner <you@gmail.com>`), `SMTP_HOST` / `SMTP_PORT` for a provider other than Gmail, `SITE_URL`.
4. **Test it.** Repo **Actions → Dive-window alerts → Run workflow**. Leave *Dry run* ticked to see the emails in the log, or untick it and put your own address in *Only check this diver* to get a real one.

Notes: GitHub schedules run in UTC and can start a few minutes late, so the job is scheduled at 04:05 and 05:05 UTC and only the run that lands just after midnight in Florida does anything. Gmail allows about 500 emails a day, which is plenty for a crew. On a public repo GitHub pauses scheduled workflows after 60 days with no commits; it emails you first, and one click on **Enable workflow** turns it back on.

## Giving people access
- **Google:** people who sign in with Google are asked for the invite code once. If they came through your invite link it's filled in for them.
- **Invite link:** share `https://dive.patrickmkiel.com/?invite=reef-crew`. The sign-up form opens with the code filled in. Each code allows 25 sign-ups by default.
- **Add someone yourself:** Supabase **Authentication → Users → Add user → Create new user**, tick *Auto Confirm User*, and send them the password. Or use **Invite user** and they'll get an email to set a password.
- **More codes** (SQL Editor):
  ```sql
  insert into invite_codes (code, label, max_uses, expires_at)
  values ('blue-heron-2027', 'Club members', 50, now() + interval '30 days');
  ```
- **Turn a code off:** `update invite_codes set max_uses = uses where code = 'reef-crew';`

## Saving and sharing plans
- **Save plan** stores the route, gear numbers, your diver profile and the forecast to your account. Opening one of your plans and saving again updates it; **Save as new** keeps the original.
- **Share** (Saved tab) a plan with a buddy who has an account by their sign-in email. It shows up in their Saved tab under *Shared with me*. They can open it and save their own copy; they can't change yours.
- **Share link** works for anyone, no account: `?share=<token>` shows a read-only plan sheet. Turn the link off from the same dialog.
- **PDF**: every plan has a printable one-page sheet (route sketch, magnetic headings, gas and battery, gases, deco notes, blank notes lines). Use **Print or save as PDF**.
- **My defaults** (Gear tab) saves your usual scooter speed, gear, cylinder, SAC, gases and gradient factors. They load every time you sign in.

## Free tier limits worth knowing
- Supabase pauses free projects after about a week with no activity. Log in to the dashboard and click Restore if that happens. Normal use of the site keeps it awake.
- Supabase's built-in email sender only allows a few emails per hour. That's fine for a small group. For more, add your own SMTP (for example a free Resend or Brevo account) under Authentication → Emails.
- The ocean current number comes from a model grid that is several miles wide, so near shore it can pick up the Gulf Stream edge and read high or low. Treat it as a guide and check on the surface before you commit.
- Open-Meteo is free for non-commercial use. If you ever charge for the site, switch to their paid API plan.

## Wreck data
The map combines FWC's artificial reef list (loaded live) with `data/wrecks.json`: every wreck on NOAA's nautical charts plus NOAA's named historic wrecks (AWOIS) between Miami-Dade and Martin County. To add or name a wreck that's missing, put it in `data/wrecks_extra.json` like this and run `python3 scripts/build_wrecks.py`:
```json
[{ "name": "Example wreck", "lat": 26.30000, "lon": -80.05000, "depthFt": 170, "notes": "Freighter, sank 1987" }]
```

## Files
- `index.html`, `css/style.css`: the page
- `js/app.js`: UI wiring
- `js/data.js`: NOAA, Open-Meteo and NWS feeds, plus the conditions rating
- `js/forecast.js`: 7-day dive windows (shared by the page and the email job)
- `scripts/alerts/send-alerts.mjs`, `.github/workflows/dive-alerts.yml`: nightly email alerts
- `js/planner.js`: DPV, gas and no-deco math (pure functions)
- `js/layers.js`: reef map, wreck, bathymetry and basemap layers plus depth/habitat lookups
- `js/route.js`, `js/geo.js`: waypoint legs, headings and times
- `js/parking.js`: OpenStreetMap parking and Google Maps links
- `js/suggest.js`: dive suggestions and the free-text request parser
- `js/login-scene.js`: login background and diver animation
- `js/sites.js`: dive sites (approximate coordinates; edit freely)
- `js/store.js`: Supabase auth and saved plans, with a localStorage fallback
- `supabase/schema.sql`: database setup

## Disclaimer
For planning only. Forecast models, especially ocean current, can be wrong near shore. Dive within your training, follow your computer, fly a dive flag and check conditions on site.

## Parking and beach data

Parking lots and the ocean shoreline for Miami Beach to Jupiter are saved in `data/parking.json`
(from OpenStreetMap), because the free public Overpass servers are often down. Refresh it now and then with
`python3 scripts/build_parking.py` (takes about 8 minutes). Outside that stretch the site asks Overpass live.

Official city parking (Fort Lauderdale on-street zones and lots, Delray Beach lots, Miami Beach garages and lots)
is in `data/parking_city.json`, built by `python3 scripts/build_city_parking.py`. ParkMobile and PayByPhone have
no public API, so city GIS data is the source for metered zones.

Crew parking spots: "Park here" saves to the `parking_spots` table (section 10 of `supabase/schema.sql`), visible to
every member. The Google parking panel in Getting there uses the same Maps Embed key as Street View.
