# ismikeworking.com

A very serious real-time answer to a very serious question: **is Mike working
on his personal projects right now?**

A weighted rule engine combines football fixtures (Liverpool above all),
the Catholic school calendar, the weather in West Chester, and a personal
calendar into one of: **Yes.** · **Probably** · **Hmm… maybe?** · **No** ·
**Nope** · **NO WAY**.

## How it works

- A daily GitHub Action (`.github/workflows/daily.yml`) fetches fixtures
  (TheSportsDB) and weather (Open-Meteo) into `data/` and commits.
- The push triggers Render's static build (`render.yaml`): `npm run build`
  compiles `data/daybrief.json` and prerenders `web/index.html`.
- The same rule engine ships to the browser and re-evaluates every minute
  in America/New_York — the verdict changes at kickoff, at the school bell,
  and at bedtime, with no server.

## Commands

| Command | Purpose |
| --- | --- |
| `npm test` | Run the engine test suite |
| `npm run fetch` | Pull fixtures + weather into `data/` |
| `npm run compile` | Build `data/daybrief.json` (add `-- --date YYYY-MM-DD` to time-travel) |
| `npm run build` | Compile + prerender the site into `web/` |

**TheSportsDB key:** The free key (`123`) caps the season, day and
next-events endpoints at a handful of events, but `eventsround.php` returns
full rounds, so the season is assembled round by round. The free tier also
blocks a client for 120 seconds once it makes more than 10 requests in a short
window, so each run makes at most 8 requests (`FETCH_MAX_REQUESTS`), spaced
2.5 seconds apart (`FETCH_DELAY_MS`), and finishes in about 20 seconds. A
premium key via the `THESPORTSDB_KEY` environment variable also works and can
take a bigger budget.

**What gets fetched:** only today's fixtures reach the site, so the fetcher
refreshes a few rounds per run and merges them into the fixture files already
in `data/`:

1. Liverpool's upcoming fixtures across ALL competitions (`eventsnext` team
   feed — catches cup ties and friendlies the league feeds miss; deduped
   against them at compile time).
2. Every Premier League and Champions League round with a game between
   yesterday and a week out, so kickoff changes and postponements land the
   same day.
3. With what is left of the budget, the rounds fetched longest ago. This
   walks the whole season roughly every two weeks and picks up rescheduled
   games and newly drawn knockout rounds.

`data/fetch-state.json` records when each round was last fetched. A round
that fails keeps its cached fixtures and goes to the front of the next run.
A new season, or an empty `data/`, fills in over about nine daily runs; to
fill it in one go, run `FETCH_MAX_REQUESTS=60 npm run fetch` and expect it to
sit out several two-minute blocks.

The Europa League is toggled off for 2026-27 since Liverpool aren't in it —
re-enable by adding `'EL'` to `LEAGUES` in `src/build/fetch.ts` and restoring
its line in `src/build/compile.ts`.

## Tuning the rules

- Rule weights and windows: `src/engine/rules/*.ts`
- Verdict thresholds: `src/engine/verdicts.ts` (`LADDER`)
- School terms, vacations, half days (`earlyDismissals`, date to `HH:MM` dismissal
  time), birthdays, Irwin days: `calendar/personal.json`
- Holy days: `src/providers/liturgical.ts`

Adding a rule: write a `Rule` in `src/engine/rules/`, register it in
`src/engine/rules/index.ts`, add a test in `tests/`.
