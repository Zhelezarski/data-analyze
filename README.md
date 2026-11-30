# Half-goals (Angular)

Finds today's football matches where teams met a condition in at least N (default 3) of their
**last 5 finished matches**. Two markets, switchable without re-scanning:

- **1st-half BTTS:** both teams scored in the first half.
- **Goal in each half:** at least one goal (either team) in the first half and at least one in
  the second half. Uses the 90-minute score, so extra-time goals don't count.

Live: https://zhelezarski.github.io/data-analyze/

## Data

[football-data.org](https://www.football-data.org) v4 API (free plan), through a small proxy that
keeps the API key out of the browser:

- `/v4/matches?dateFrom=&dateTo=`: the day's fixtures
- `/v4/competitions/{id}/matches?status=FINISHED`: every finished match of a competition this
  season, including the half-time score. One request covers every team in that competition.

The free plan covers about 12 competitions (Premier League, Championship, La Liga, Serie A,
Bundesliga, Ligue 1, Eredivisie, Primeira Liga, Brasileirão, Champions League, plus the
World Cup and Euros when they're on). "Last 5" is counted across the competitions loaded in
the scan, so a team's domestic cup games aren't included.

The free plan allows 10 requests/minute. If a scan hits that, the app waits and carries on
by itself.

## Use

The page loads today's fixtures and scans them straight away.

- Pick the market at the top, then set the rule: "At least [3] of their last 5, for [both teams]".
- Use the arrows or tap the date to change day. Tap competitions to filter.
- Each team gets five split squares, one per past game (oldest to newest). The left side is
  the 1st half, the right side the 2nd. Dark green means the game counted for the market.
- Tap a match to see the scores behind the squares.

Changing the market or rule updates instantly, and your settings are remembered.

## Run locally

```bash
npm install
npm start          # http://localhost:4200
```

Local runs use the same hosted proxy.

## Deployment

- **App:** GitHub Pages, built and deployed by `.github/workflows/deploy.yml` on every push to `main`.
- **Proxy:** Supabase Edge Function `sofa-proxy` (source in `supabase/functions/sofa-proxy/`).
  It only forwards the two read-only endpoints above and caches responses for a few minutes.
  The API key is stored as the function secret `FOOTBALL_DATA_KEY`.
