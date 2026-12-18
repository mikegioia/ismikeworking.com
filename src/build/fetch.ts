import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import {
  DEFAULT_MAX_REQUESTS,
  fetchLiverpoolFixtures,
  fetchRounds,
  mergeRounds,
  planRounds,
  roundKey,
  seasonSlug,
  type FetchState,
  type Fixture,
  type LeagueCode,
} from '../providers/football';
import { fetchForecast } from '../providers/weather';
import { nyDateString } from '../lib/time';

const DATA_DIR = new URL('../../data/', import.meta.url).pathname;
const STATE_FILE = 'fetch-state.json';

// Europa League is toggled off for 2026-27 — Liverpool aren't in it. Re-enable by
// adding 'EL' here and restoring the fixtures-EL.json read in compile.ts.
const LEAGUES: LeagueCode[] = ['PL', 'CL'];

function readJson<T>(file: string, fallback: T): T {
  const path = `${DATA_DIR}${file}`;
  if (!existsSync(path)) return fallback;
  return JSON.parse(readFileSync(path, 'utf8')) as T;
}

function writeJson(file: string, value: unknown) {
  writeFileSync(`${DATA_DIR}${file}`, JSON.stringify(value, null, 2) + '\n');
}

async function attempt(name: string, file: string, get: () => Promise<unknown>) {
  try {
    writeJson(file, await get());
    console.log(`fetched ${name} -> data/${file}`);
  } catch (err) {
    console.warn(`WARN: ${name} fetch failed, keeping existing data/${file}:`, err);
  }
}

/**
 * Refreshes the league fixture files a few rounds at a time: the rounds in
 * play around today plus the stalest of the rest, merged into what is
 * already on disk. Anything that fails keeps its cached copy and stays
 * first in line for the next run.
 */
async function refreshLeagues(today: string, season: string, budget: number) {
  const state = readJson<FetchState | null>(STATE_FILE, null);
  // A new season starts from scratch; last season's fixtures can never be today's.
  const sameSeason = !state || state.season === season;
  const fetched = state && sameSeason ? { ...state.fetched } : {};
  const cached = new Map<LeagueCode, Fixture[]>(
    LEAGUES.map((c) => [c, sameSeason ? readJson<Fixture[]>(`fixtures-${c}.json`, []) : []])
  );

  const plan = planRounds({
    competitions: LEAGUES,
    cached: [...cached.values()].flat(),
    fetched,
    today,
    budget,
  });
  const results = await fetchRounds(plan, season);

  for (const competition of LEAGUES) {
    const rounds = new Map<string, Fixture[]>();
    for (const ref of plan) {
      const fixtures = results.get(roundKey(ref.competition, ref.round));
      if (ref.competition === competition && fixtures) rounds.set(ref.round, fixtures);
    }
    if (rounds.size === 0 && sameSeason) continue;
    const merged = mergeRounds(cached.get(competition)!, rounds);
    writeJson(`fixtures-${competition}.json`, merged);
    console.log(
      `refreshed ${competition} rounds ${[...rounds.keys()].join(', ') || '(none)'} ` +
        `-> data/fixtures-${competition}.json (${merged.length} fixtures)`
    );
  }

  for (const key of results.keys()) fetched[key] = today;
  writeJson(STATE_FILE, { season, fetched } satisfies FetchState);
}

mkdirSync(DATA_DIR, { recursive: true });
const today = nyDateString(Date.now());
const season = seasonSlug(today);
const maxRequests = Number(process.env.FETCH_MAX_REQUESTS ?? DEFAULT_MAX_REQUESTS);

// Liverpool's own feed goes first: it is the one request the verdict leans on most.
await attempt("Liverpool fixtures (all competitions)", 'fixtures-LFC.json', () => fetchLiverpoolFixtures());
try {
  await refreshLeagues(today, season, maxRequests - 1);
} catch (err) {
  console.warn('WARN: league fixtures refresh failed, keeping existing data:', err);
}
await attempt('Weather forecast', 'weather.json', () => fetchForecast());
