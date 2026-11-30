# First-half BTTS scanner (Angular)

Finds today's football matches where teams had **both teams scoring in the 1st half** in at
least N (default 3) of their **last 5 finished matches**.

Data comes from SofaScore's public JSON endpoints (the same data its website loads):
- `/api/v1/sport/football/scheduled-events/{date}` – the day's fixtures
- `/api/v1/team/{id}/events/last/0` – a team's recent matches, including the half-time score (`period1`)

## Run

Requires Node 18+.

```bash
npm install
npm start          # opens http://localhost:4200
```

`npm start` matters: the browser can't call SofaScore directly (CORS), so the Angular dev
server proxies `/sofa/*` to `api.sofascore.com` (see `proxy.conf.json`).

## Use

1. Pick the date (defaults to today) and click **Load matches**.
2. Optionally narrow by league/country (e.g. `Premier League`, `Italy`) – a full day can be
   1,000+ matches and every team needs its own request.
3. Choose the threshold (default **3 / 5**) and whether it must hold for **both teams**,
   **either team**, only home or only away.
4. Click **Scan**. The big number is how many matches qualify. Click a row to see each
   team's last 5 half-time scores (green = both scored in the 1st half).

Changing threshold/mode after a scan updates the results instantly – no re-scan needed.

## Notes

- "Last 5" means the last 5 finished matches *before* the fixture's kick-off, all competitions,
  skipping any match with no half-time data.
- SofaScore's endpoints are unofficial and may rate-limit (403). If that happens, wait a bit or
  lower `concurrency` in `app.component.ts`.

## Deployment

- **App:** GitHub Pages, built and deployed by `.github/workflows/deploy.yml` on every push to `main`.
  Live at https://zhelezarski.github.io/data-analyze/
- **Proxy:** Supabase Edge Function `sofa-proxy` (source in `supabase/functions/sofa-proxy/`).
  It only forwards the two read-only SofaScore endpoints above. On localhost the app uses the
  `ng serve` proxy instead.
