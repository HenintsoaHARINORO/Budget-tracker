# Budget-tracker

A simple, offline-first budget manager. Everything is accumulated (no monthly reset). Data stays local on your device.

## Features

- **What's left** (main pot, all time)
- **Spent today**
- **Savings** (separate pot)
- **Top up** / **Add expense** (amount + optional note, date defaults to today)
- **Move money** between Pot and Savings (both ways)
- Amounts entered in **MUR** with **Ariary (Ar)** conversion shown below
- Editable conversion rate in Settings (default: `1 MUR = 100 Ar`)
- **Bank-style statements**: Excel (`.xlsx`) and PDF, grouped by day with opening balance → transactions → closing balance, MUR + Ar columns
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

## CI

GitHub Actions runs `npm test` on every push and pull request to `main`. See `.github/workflows/ci.yml`.

## CD (Netlify)

Every push to `main` runs the tests, builds `dist/`, and deploys it to Netlify. See `.github/workflows/cd.yml`.

One-time setup:

1. In Netlify, create a site (**Add new site → Deploy manually**) — you can drop the `dist/` folder to create it.
2. Get a **personal access token**: Netlify → *User settings → Applications → Personal access tokens → New access token*.
3. Get the **Site ID**: your site → *Site settings → General → Site details*.
4. In GitHub: repo → *Settings → Secrets and variables → Actions → New repository secret*:
   - `NETLIFY_AUTH_TOKEN` = the token
   - `NETLIFY_SITE_ID` = the site ID
5. Push to `main`. The workflow deploys automatically; before the secrets are set it safely skips the deploy.

Your live URL will be `https://<site-name>.netlify.app`. Open it once while online, then "Add to Home Screen" — the service worker makes it work offline afterward.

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
- `.github/workflows/` — CI (tests) and CD (Netlify deploy)
- `netlify.toml` — Netlify build command, publish dir, cache/security headers
