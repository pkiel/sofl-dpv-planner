# Kiel Dive Tools

A free, static website of dive planning tools. Switch between them with the waffle menu in the header.

## DPV Dive Planner

The default page: plans scooter (DPV) beach dives in South Florida.

- **Conditions:** live NOAA tide predictions, Open-Meteo wind, seas, swell, water temperature and ocean current, NWS alerts, and a Good / Fair / Poor call for your entry time.
- **Dive plan:** shows what your route (or a planned distance out) needs in gas, battery and bailout, against what you carry. It doesn't cap the dive at a turn point and doesn't plan deco. It also shows how long a kick home would take if the scooter dies at the farthest point.
- **Gear and gas:** list every cylinder you carry as back gas, stage or deco. Pick a common US cylinder (AL40, AL80, LP85, HP100, doubles such as 2x AL40 or 2x LP85) or enter a custom one, and a nitrox or trimix from the list or your own (`32` or `18/45`). Max depth follows your deepest waypoint until you type your own. The reserve is min gas sized for the farthest point from shore: a minute of problem solving at max depth and the climb to the surface, plus a buddy towing you to shore at 33 ft (2 ATA) and 100 ft/min, while two divers breathe your gas at a stressed SAC of 0.75 cu ft/min each. Time at depth and the climb (10 ft/min) are counted at the average of the two depths. Rebreather divers switch the rig to CCR and the cylinder becomes bailout: the same method for one diver. If you carry deco gas, min gas and bailout climb only to the switch depth of the first one (MOD at 1.6 ppO2: 70 ft for EAN50, 20 ft for oxygen) plus a minute to switch, and the ride home is on each diver's own deco gas.
- **Accounts:** email and password logins through Supabase. Sign-up only works with an invite link you share, or you add people yourself. Visitors do not need a Claude account.
- **Map and route:** satellite, street and bathymetry basemaps with the FWC Unified Florida Reef Tract Map (reef habitat), FWC artificial reefs and wrecks, NOAA bathymetry (NCEI DEM mosaic, BlueTopo and NOS surveys) and OpenStreetMap parking. Draw waypoints from your entry to get a dive card with magnetic headings, scoot times at 100 ft/min, depths, bottom type and wrecks near the route.
- **Coordinates:** tap the map to see a point's coordinates with its depth and bottom type. Type coordinates in the search box (`25.7058 -80.07977`, `25 42.348N 80 04.786W` or degrees, minutes and seconds) to jump there and drop a pin.
- **Save location:** tap any spot without a pin, choose Save location, and name it as a wreck, artificial reef, natural reef or coral site, with depth, relief, type, year and a description. Every member sees it on the map and in search. Only the person who saved it can edit or delete it.
- **Suggest a dive:** describe what you want to see (or tick boxes) and get beach sites and wrecks you can reach at your scoot speed. It's rule-based for now and built so an AI chat can be added later.
- **Getting there:** nearest public parking, Google Maps directions and Street View.
- **Saved plans:** each user's plans, routes included, are private to them.
- **Best days to dive:** the Conditions tab shows the next 7 days at your site, each day's best entry window (Good / Fair / Poor, held for at least 2 hours in daylight, high tide noted) and why. Click a day to load it.
- **Email alerts:** each diver picks sites, Good or Good-or-Fair, entry hours and dive days, then gets an email the night a window opens up in the next 7 days, a heads-up if one falls apart, and/or a weekly outlook.

## Deco Planner

`/?tool=deco`: decompression schedules for open circuit and CCR. **Not a validated decompression tool.** Check every schedule against [Abysner](https://github.com/NeoTech-Software/Abysner) and another planner before diving it.

- **Planner:** Bühlmann ZH-L16C with gradient factors. Shows the profile with its ceiling, the full schedule, run time, time to surface, CNS and OTU. CCR dives get the schedule on the loop and a bailout from the end of the bottom time.
- **Multi-level and repetitive dives:** add levels to a dive, and dives after a surface interval. Each dive has its own gases.
- **Gas needed:** min gas uses the same formula as the DPV planner (a minute at depth, the climb at 10 ft/min to the next gas, a minute to switch) for two divers on open circuit or one on CCR, plus any stops done on that gas. Deco gas counts every minute from its switch on.
- **Gas switches:** oxygen at 20 ft, 50% at 70, 35/25 and 32% at 120, 21/35 at 190. Any other gas is switched to at its 1.6 ppO2 depth.
- **Generate pragmatic tables:** A6 cards for a range of depths and bottom times, with the stops evened out into a few rows, as a PDF.
- **Saved:** named plans, and defaults the page opens with. Both are kept with the account.

Everything runs on free tiers: GitHub Pages (hosting), Supabase Free (logins and database), and keyless public data APIs.

With `shared/config.js` left empty the site runs in **demo mode**: no login, plans saved in the browser only. That's handy for trying it before Supabase is set up.

## Setup (about 20 minutes)

### 1. Supabase (logins and saved plans)
1. Sign up at https://supabase.com and create a new project on the **Free** plan. Pick the US East region.
2. Open **SQL Editor → New query**, paste all of `supabase/schema.sql`, and click **Run**.
   It creates the plans table, the invite-code table, the rule that blocks sign-ups without a valid code, and a first code, `reef-crew`.
3. **Authentication → Sign In / Providers → Email**: keep Email enabled and **Confirm email** turned on.
4. **Authentication → URL Configuration**: set **Site URL** to your site address, for example `https://dive.patrickmkiel.com`, and add the same address under **Redirect URLs**.
5. **Project Settings → API**: copy the **Project URL** and the **anon / publishable key** into `shared/config.js`. The anon key is meant to be public; row-level security keeps each user's data private.

### 2. GitHub Pages (hosting)
1. The code lives in `pkiel/sofl-dpv-planner`. GitHub Pages on a free account needs the repo to be public (Settings → General → Danger Zone → Change visibility). Nothing secret is in the code.
2. Repo **Settings → Pages**: Source = *Deploy from a branch*, Branch = `main`, folder = `/ (root)`.

### 3. Your domain
1. At your domain registrar, add a **CNAME** record: name `dive`, value `pkiel.github.io`.
2. Back in **Settings → Pages → Custom domain**, enter `dive.patrickmkiel.com`, save, and tick **Enforce HTTPS** once it's offered.

### 4. Google sign-in (optional)
Google users still need an invite code: after their first Google sign-in, the site asks for the code before they can use it.
1. In the [Google Cloud console](https://console.cloud.google.com/), create a project (any name, e.g. "Kiel Dive Tools").
2. Open **APIs & Services → OAuth consent screen** (also called Google Auth Platform). Choose **External**, fill in the app name and your email, and add `patrickmkiel.com` as an authorized domain. Under **Audience**, click **Publish app** so anyone can sign in, not only test users. The basic email and profile scopes don't need Google review.
3. Go to **Credentials → Create credentials → OAuth client ID**, type **Web application**.
   - Authorized JavaScript origins: `https://dive.patrickmkiel.com`
   - Authorized redirect URIs: `https://qzpuvwkfwxugrykwdpce.supabase.co/auth/v1/callback`
4. Copy the **Client ID** and **Client secret** into Supabase **Authentication → Sign In / Providers → Google**, turn it on, and save. The client secret goes only into Supabase, never into the site code.

### 5. Street View inside the page (optional)
Without a key, Street View opens in a new tab. To show it inside the page, create a **Maps Embed API** key in Google Cloud (the Embed API has no per-use charge, but Google requires a billing account on the project), restrict it to `https://dive.patrickmkiel.com/*`, and paste it into `GOOGLE_MAPS_EMBED_KEY` in `shared/config.js`.

### 6. Dive-window email alerts (optional, free)
Everything runs inside Supabase: a Supabase Edge Function (`dive-alerts`) checks every diver's sites with the same rules as the Conditions tab and sends the emails through [Resend](https://resend.com) (free: 3,000 emails a month, 100 a day). A `pg_cron` job calls it just after midnight Florida time. No password or key goes into GitHub: the only secret is a send-only Resend key, kept in Supabase's Edge Function secrets.

1. **Resend.** Sign up at resend.com. Under **Domains**, add `patrickmkiel.com` and add the DNS records it shows at your domain registrar (they sit on a `send` subdomain and don't touch your site). Then under **API Keys**, create a key with **Sending access** only, limited to that domain. Until the domain is verified, Resend only delivers to your own sign-up address.
2. **Deploy the function.** Supabase **Edge Functions → Deploy a new function → Via Editor**, name it `dive-alerts`, replace the sample with the whole of `supabase/functions/dive-alerts/index.ts`, and click **Deploy**. On the function's page, turn **off** "Enforce JWT verification" (the nightly job calls it without a key; without the project's secret key the function can only do the normal once-a-night run).
3. **Secrets.** **Edge Functions → Secrets**: add `RESEND_API_KEY` (the Resend key). Emails come from `Kiel Dive Tools <alerts@patrickmkiel.com>`; add `MAIL_FROM` only to change that. Supabase already gives the function its own URL and database key.
4. **Schedule.** Re-run `supabase/schema.sql` in the SQL Editor. Section 11 makes the settings table and section 12 schedules the nightly call.
5. **Test.** On the function's page, open **Test**, choose the **service role / secret** key, and send the body `{"dry_run": true, "force": true}` to see the emails it would send, or `{"force": true, "only_email": "you@example.com"}` to get a real one.

To change the function's code, edit `tools/dpv/alerts/` or the rules in `tools/dpv/core/`, run `npm install && npm run build:alerts`, and paste the new `index.ts` again.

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
- **PDF**: every plan has a printable one-page sheet (route sketch on a plain, satellite, bathymetry or FWC reef map background, magnetic headings, gas and battery, gases, deco notes, blank notes lines). Use **Print or save as PDF**.
- **My defaults** (Gear tab) saves your usual scooter speed, gear, cylinders and gases, SAC and gradient factors. They load every time you sign in.

## Free tier limits worth knowing
- Supabase pauses free projects after about a week with no activity. Log in to the dashboard and click Restore if that happens. Normal use of the site keeps it awake.
- Supabase's built-in email sender only allows a few emails per hour. That's fine for a small group. For more, add your own SMTP (for example a free Resend or Brevo account) under Authentication → Emails.
- The ocean current number comes from a model grid that is several miles wide, so near shore it can pick up the Gulf Stream edge and read high or low. Treat it as a guide and check on the surface before you commit.
- Open-Meteo is free for non-commercial use. If you ever charge for the site, switch to their paid API plan.

## Wreck data
The map combines FWC's artificial reef list (loaded live) with `tools/dpv/data/wrecks.json`: every wreck on NOAA's nautical charts plus NOAA's named historic wrecks (AWOIS) between Miami-Dade and Martin County. To add or name a wreck that's missing, put it in `tools/dpv/data/wrecks_extra.json` like this and run `python3 tools/dpv/scripts/build_wrecks.py`:
```json
[{ "name": "Example wreck", "lat": 26.30000, "lon": -80.05000, "depthFt": 170, "notes": "Freighter, sank 1987" }]
```
`reliefFt`, `category` (the line under the name), `source` and `details` are optional. `details` is a list of paragraphs the popup keeps behind "History and layout".

`tools/dpv/data/miami_dade_reefs.json` adds the sites in [Miami-Dade County's reef catalog](https://www.miamidade.gov/resources/environment/documents/artificial-reef-catalog.pdf) (November 2025) that FWC's list leaves out. The county gives positions in degrees and decimal minutes; the file holds decimal degrees. `type` is `Vessel` for wrecks, or the material for artificial reefs. `corrections` holds the county positions and depths that replace FWC's where the two disagree by more than 50 m, matched on FWC's `DeployID`.

## Code
Plain JavaScript modules, HTML and CSS. The site itself has no build step: GitHub Pages serves the repo as it is, so a change is live once it's on `main`.

Each tool has its own folder, and anything more than one tool uses is in `shared/`. Tools import from `shared/`, never from each other.

```
index.html          the page: sign-in, header and a container for each tool
shared/             used by every tool
  app.js            starts the site: sign-in, shared plans, then the tool in the address
  tools.js          the list of tools, with the steps for adding one
  config.js         Supabase and Google keys
  style.css         base styles, header, sign-in, dialogs
  core/             gas mixes and cylinders, the min gas formula
  lib/              small helpers
  services/         store.js: accounts and saved data
  ui/               sign-in and the waffle menu
  vendor/           open source libraries
tools/
  dpv/              DPV Dive Planner
  deco/             Deco Planner
scripts/            builds shared/vendor and the preload list in index.html
supabase/           database setup and the deployed email function
```

`shared/vendor/` holds the libraries, bundled into the repo so the site doesn't depend on a CDN: [Leaflet](https://leafletjs.com) (map), [lit-html](https://lit.dev) (screens), [SortableJS](https://sortablejs.github.io/Sortable/) (dragging stops) and [supabase-js](https://github.com/supabase/supabase-js) (accounts).

### DPV Dive Planner (`tools/dpv/`)
- `start.js`: starts every panel and handles links from alert emails. `dpv.css`: its styles
- `trip.js`: the dive being planned (entry, stops, names). `trip-actions.js` is the only place that changes it
- `core/`: pure math and rules, no page or network. `planner.js` (gas, battery, bailout), `route.js` (legs, headings, best order), `conditions.js` (Good / Fair / Poor), `dive-windows.js` (best days), `suggest.js`, `search.js`, `coordinates.js`, `sites.js` (dive sites; edit freely)
- `services/`: everything that talks to a server. `weather.js` (NOAA, Open-Meteo, NWS), `gis.js` (depth, reefs, corals), `parking.js`, `geocode.js`
- `map/`: the Leaflet map, markers, route line and Measure
- `ui/`: one file per panel or dialog
- `alerts/`: nightly email alerts, built into `supabase/functions/dive-alerts/index.ts`
- `tools/dpv/data/`: saved wrecks, reefs and parking. `scripts/build_*.py` rebuild them
- `test/`

### Deco Planner (`tools/deco/`)
- `start.js`: draws the page from one `setup` object after every change. `deco.css`: its styles, loaded with the tool
- `core/`: pure math. `engine.js` (the port of Abysner's planner), `setup.js` (the form's values, limits and defaults), `plan.js` (dives, schedules and gas), `tables.js` (pragmatic tables), `card.js` and `pdf.js` (the cards)
- `ui/`: the form, results, chart, tables dialog and saved plans
- `test/`: `abysner-reference.json` has Abysner's own reference dives, and `example-tables.json` the 190 dives from the original Python table builder. Both must keep passing after any change to the math

In the DPV planner, panels don't call each other. An action changes the trip and announces it (`shared/lib/events.js`), and each panel redraws itself.

For development, run `npm install` once, then:
- `npx serve` (or any static server) to open the site locally
- `npm test` for the gas, route, dive-window and alert rules
- `npm run lint` and `npm run format`
- `npm run preloads` after adding, moving or removing a module
- `npm run build:vendor` after changing a library version in `package.json`
- `npm run build:alerts` after changing the email alerts

## Disclaimer
For planning only. Forecast models, especially ocean current, can be wrong near shore. Dive within your training, follow your computer, fly a dive flag and check conditions on site.

## Parking and beach data

Parking lots and the ocean shoreline for Miami Beach to Jupiter are saved in `tools/dpv/data/parking.json`
(from OpenStreetMap), because the free public Overpass servers are often down. Refresh it now and then with
`python3 tools/dpv/scripts/build_parking.py` (takes about 8 minutes). Outside that stretch the site asks Overpass live.

Official city parking (Fort Lauderdale on-street zones and lots, Delray Beach lots, Miami Beach garages and lots)
is in `tools/dpv/data/parking_city.json`, built by `python3 tools/dpv/scripts/build_city_parking.py`. ParkMobile and PayByPhone have
no public API, so city GIS data is the source for metered zones.

Crew parking spots: "Park here" saves to the `parking_spots` table (section 10 of `supabase/schema.sql`), visible to
every member. "Save location" saves to `saved_places` (section 13) the same way. The Google parking panel in Getting there uses the same Maps Embed key as Street View.

## License
[AGPL-3.0](LICENSE). The Deco Planner's engine is a port of [Abysner](https://github.com/NeoTech-Software/Abysner), which uses that license. If you run a changed copy of this site, share its source too.
