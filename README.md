# Budget-tracker

A simple, offline-first budget manager. Everything is accumulated (no monthly reset). Data stays local on your device.

## Features

- **What's left** (main pot, all time)
- **Spent today** with an additive per-day **pocket** (cash brought outside). Adding a pocket moves that money out of the big pot once; expenses then reduce only the pocket. Any pocket money left unused at the end of the day goes back to the big pot automatically
- **Daily pocket alert**: warning at 60% of today's pocket; once the pocket is fully used, expenses are blocked until you **add another pocket**, and the app says **You have used your pocket for today**
- **Automatic expense classification**: expenses are categorised from note keywords (e.g. Lunch → Food, Taxi → Transport) and shown in the activity list
- **Weekly and monthly reports**: daily spending bar chart with period totals and a category breakdown; navigate previous/next periods (weeks run Monday–Sunday)
- **Savings** (separate pot)
- **Top up** / **Add expense** (expense needs a pocket with money left; top ups are always allowed)
- **Move money** between Pot and Savings (both ways)
- Configurable currencies in Settings (main currency + equivalent currency), not fixed to MUR
- Editable conversion rate in Settings (default: `1 MUR = 100 Ar`)
- **Bank-style statements**: Excel (`.xlsx`) and PDF, grouped by day with opening balance → transactions → closing balance, with both currency columns
- **Automatic daily report**: when you open the app on a new day, it generates and downloads the previous day's Excel + PDF statement (once per day)
- Manual **Excel** / **PDF** buttons for an all-time statement at any time
- Works offline and can be installed as a PWA
- Local-only storage (no account, no sync, no backend)

## Run locally

Because this is a PWA (service worker), serve it over `http://localhost` (not `file://`).

From this folder:

```bash
python3 -m http.server 8000
```

Then open:

- http://localhost:8000

## Install (PWA)

- Desktop (Chrome/Edge): use the "Install app" icon in the address bar.
- Mobile: open in the browser and choose "Add to Home Screen".

## Data & privacy

- Data is stored in your browser's `localStorage` on this device.
- No data is sent anywhere. Statements are generated on the device.
- Clearing browser/site data will erase the budget data and the record of which daily reports were generated.
- A web app cannot silently choose an arbitrary phone folder: automatic reports trigger a normal browser download (usually to Downloads/Files). If the browser blocks automatic downloads, use the **Excel** / **PDF** buttons.

## Tests

Automated tests use Node's built-in test runner — no npm packages to install. They cover every function in the core logic (money math, formatting, validation, storage), every UI function via a headless DOM harness, and the service worker's install/activate/fetch handlers.

```bash
npm test
```

With coverage:

```bash
npm run test:coverage
```

## CI / CD

One GitHub Actions workflow (`.github/workflows/ci.yml`) does both:

```text
push / PR to main → npm test
                       │
                       └─ (green push to main only) → POST Netlify build hook
                                                          → npm run build → dist/ → live
```

A failing test never deploys. See `.github/workflows/ci.yml` and `netlify.toml`.

One-time setup:

1. Netlify → **Add new site → Import an existing project** → GitHub → select `Budget-tracker`. Keep builds **Active** (don't use "Stop builds" — that also disables build hooks).
2. In Netlify: **Project configuration → Developer settings → Continuous deployment → Build hooks → Add build hook**, name it e.g. `GitHub Actions`, branch `main`, then copy the URL.
3. In GitHub: repo → **Settings → Secrets and variables → Actions → New repository secret**:
   - `NETLIFY_DEPLOY_HOOK_URL` = the hook URL from step 2.
4. Push to `main`. `netlify.toml`'s `ignore` command skips plain push builds; only the hook build from green CI publishes. (You'll see skipped deploys for the pushes — that's expected.)

Until the secret is set, the deploy step safely skips instead of failing CI.

Your live URL is `https://hijery.netlify.app`. Open it once while online, then "Add to Home Screen" — the service worker makes it work offline afterward.

To build locally: `npm run build` (outputs `dist/`). To preview locally: `npm run serve`.

## Files

- `index.html` — app UI
- `styles.css` — styles
- `budget-core.js` — pure, testable logic (money math, formatting, validation)
- `export.js` — dependency-free XLSX/PDF writers and statement builder
- `app.js` — DOM wiring + local storage
- `sw.js` — offline cache (service worker)
- `manifest.webmanifest` — PWA manifest
- `icon.svg` — app icon
- `test/` — automated tests + tiny DOM fakes
- `scripts/build.js` — copies app files into `dist/` for deployment
- `.github/workflows/` — CI (tests)
- `netlify.toml` — Netlify build command, publish dir, cache/security headers
