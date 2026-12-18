export interface Fixture {
  competition: 'PL' | 'CL' | 'EL' | 'CUP';
  date: string;
  kickoffUtc: string | null;
  home: string;
  away: string;
  round: string;
  isFinal: boolean;
  isKnockout: boolean;
}

export const LEAGUE_IDS = { PL: 4328, CL: 4480, EL: 4481 } as const;

export const LIVERPOOL_TEAM_ID = 133602;

/** strLeague values from team feeds mapped to our competition codes; anything else is CUP. */
const LEAGUE_NAMES: Record<string, Fixture['competition']> = {
  'English Premier League': 'PL',
  'UEFA Champions League': 'CL',
  'UEFA Europa League': 'EL',
};

const KNOCKOUT_ROUNDS = new Set(['125', '150', '160', '200']);

export function seasonSlug(nyDate: string): string {
  const year = Number(nyDate.slice(0, 4));
  const month = Number(nyDate.slice(5, 7));
  return month >= 7 ? `${year}-${year + 1}` : `${year - 1}-${year}`;
}

interface RawEvent {
  idEvent?: string | null;
  strHomeTeam?: string | null;
  strAwayTeam?: string | null;
  dateEvent?: string | null;
  strTimestamp?: string | null;
  intRound?: string | null;
  strEvent?: string | null;
  strFilename?: string | null;
  strLeague?: string | null;
}

/**
 * Round codes that make up a season, per competition. The free-tier API
 * caps eventsseason.php at 15 events, but eventsround.php returns full
 * rounds, so the season is assembled round by round.
 *
 * PL plays a plain 38-round season. CL/EL use TheSportsDB's special codes
 * on top of the league-phase rounds: 100/125/150/160/180/200 for the
 * knockout stages, 400/410/420/430 for qualifying, 500 for playoffs.
 * Rounds that don't exist for a season just return no events.
 */
export function roundCodes(competition: Fixture['competition']): string[] {
  if (competition === 'PL') {
    return Array.from({ length: 38 }, (_, i) => String(i + 1));
  }
  return [
    ...Array.from({ length: 10 }, (_, i) => String(i + 1)),
    '100', '125', '150', '160', '180', '200',
    '400', '410', '420', '430', '500',
  ];
}

/** Dedupe raw events by idEvent, falling back to date|home|away. */
export function dedupeEvents(events: RawEvent[]): RawEvent[] {
  const seen = new Set<string>();
  const unique: RawEvent[] = [];
  for (const e of events) {
    const key = e.idEvent ?? `${e.dateEvent}|${e.strHomeTeam}|${e.strAwayTeam}`;
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(e);
  }
  return unique;
}

function normalizeEvent(raw: RawEvent, competition: Fixture['competition']): Fixture | null {
  if (!raw?.strHomeTeam || !raw.strAwayTeam || !raw.dateEvent) return null;
  const round = raw.intRound ?? '';
  const nameHasFinal =
    /\bFinal\b/i.test(raw.strEvent ?? '') || /\bFinal\b/i.test(raw.strFilename ?? '');
  const isFinal = round === '160' || nameHasFinal;
  const month = Number(raw.dateEvent.slice(5, 7));
  const isKnockout =
    isFinal ||
    KNOCKOUT_ROUNDS.has(round) ||
    ((competition === 'CL' || competition === 'EL') && month >= 2 && month <= 6);
  return {
    competition,
    date: raw.dateEvent,
    kickoffUtc: raw.strTimestamp ? `${raw.strTimestamp.replace(/Z?$/, '')}Z` : null,
    home: raw.strHomeTeam,
    away: raw.strAwayTeam,
    round,
    isFinal,
    isKnockout,
  };
}

export function normalizeEvents(events: unknown[], competition: Fixture['competition']): Fixture[] {
  const fixtures: Fixture[] = [];
  for (const raw of events as RawEvent[]) {
    const fixture = normalizeEvent(raw, competition);
    if (fixture) fixtures.push(fixture);
  }
  return fixtures;
}

/** Normalize a team feed, where each event carries its own competition via strLeague. */
export function normalizeTeamEvents(events: unknown[]): Fixture[] {
  const fixtures: Fixture[] = [];
  for (const raw of events as RawEvent[]) {
    const competition = LEAGUE_NAMES[raw?.strLeague ?? ''] ?? 'CUP';
    const fixture = normalizeEvent(raw, competition);
    if (fixture) fixtures.push(fixture);
  }
  return fixtures;
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export type LeagueCode = keyof typeof LEAGUE_IDS;

export interface RoundRef {
  competition: LeagueCode;
  round: string;
}

/** Bookkeeping for the incremental sweep, persisted as data/fetch-state.json. */
export interface FetchState {
  season: string;
  /** roundKey -> NY date of the last successful fetch of that round. */
  fetched: Record<string, string>;
}

export const roundKey = (competition: string, round: string) => `${competition}:${round}`;

/**
 * Total TheSportsDB requests one run may make. Measured on the free key:
 * the 11th request inside a short window gets a 429 and a 120-second block,
 * so a run has to stay in single digits to never be throttled.
 */
export const DEFAULT_MAX_REQUESTS = 8;

/** A round counts as in play when a cached fixture falls in [today - 1, today + 7]. */
const IN_PLAY_DAYS_BACK = 1;
const IN_PLAY_DAYS_AHEAD = 7;

function shiftDate(date: string, days: number): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
}

/**
 * Chooses which rounds to request this run, at most `budget` of them.
 *
 * Only today's fixtures reach the site, so a full-season sweep every day is
 * wasted work. Rounds in play around today come first (nearest date first),
 * so kickoff changes and postponements land the same day. What is left of
 * the budget goes to the rounds fetched longest ago, never-fetched first,
 * which walks the rest of the season over a couple of weeks and picks up
 * rescheduled games and newly drawn knockout rounds.
 */
export function planRounds(input: {
  competitions: LeagueCode[];
  cached: Fixture[];
  fetched: Record<string, string>;
  today: string;
  budget: number;
}): RoundRef[] {
  const { competitions, cached, fetched, today, budget } = input;
  const from = shiftDate(today, -IN_PLAY_DAYS_BACK);
  const to = shiftDate(today, IN_PLAY_DAYS_AHEAD);

  const isCached = new Set<string>();
  const inPlayDate = new Map<string, string>();
  for (const f of cached) {
    const key = roundKey(f.competition, f.round);
    isCached.add(key);
    if (f.date < from || f.date > to) continue;
    const nearest = inPlayDate.get(key);
    if (!nearest || f.date < nearest) inPlayDate.set(key, f.date);
  }

  const inPlay: RoundRef[] = [];
  const rest: RoundRef[] = [];
  for (const competition of competitions) {
    for (const round of roundCodes(competition)) {
      const ref = { competition, round };
      (inPlayDate.has(roundKey(competition, round)) ? inPlay : rest).push(ref);
    }
  }

  const key = (r: RoundRef) => roundKey(r.competition, r.round);
  inPlay.sort((a, b) => inPlayDate.get(key(a))!.localeCompare(inPlayDate.get(key(b))!));
  // Array.prototype.sort is stable, so ties keep competition and round order.
  rest.sort(
    (a, b) =>
      (fetched[key(a)] ?? '').localeCompare(fetched[key(b)] ?? '') ||
      Number(isCached.has(key(a))) - Number(isCached.has(key(b)))
  );

  return [...inPlay, ...rest].slice(0, Math.max(0, budget));
}

/**
 * Folds freshly fetched rounds into one competition's cached fixtures. A
 * round that came back with fixtures replaces the cached copy wholesale, so
 * a moved game does not linger on its old date. A round that came back empty
 * leaves the cache alone. Sorted so the data file diffs stay small.
 */
export function mergeRounds(cached: Fixture[], rounds: Map<string, Fixture[]>): Fixture[] {
  const replaced = new Set<string>();
  const fresh: Fixture[] = [];
  for (const [round, fixtures] of rounds) {
    if (fixtures.length === 0) continue;
    replaced.add(round);
    fresh.push(...fixtures);
  }
  const freshMatchups = new Set(fresh.map((f) => `${f.date}|${f.home}|${f.away}`));
  const kept = cached.filter(
    (f) => !replaced.has(f.round) && !freshMatchups.has(`${f.date}|${f.home}|${f.away}`)
  );
  const sortKey = (f: Fixture) => `${f.date}|${f.kickoffUtc ?? ''}|${f.home}|${f.away}`;
  return [...kept, ...fresh].sort((a, b) => sortKey(a).localeCompare(sortKey(b)));
}

class RateLimitedError extends Error {}

/** How long to sit out a 429: the server's Retry-After, else its observed 120s block. */
function retryAfterMs(res: Response): number {
  const header = res.headers.get('retry-after');
  const seconds = header === null ? NaN : Number(header);
  return (Number.isFinite(seconds) && seconds >= 0 ? Math.min(seconds, 180) : 120) * 1000;
}

async function getEvents(url: string): Promise<RawEvent[]> {
  let res = await fetch(url);
  if (res.status === 429) {
    const waitMs = retryAfterMs(res);
    console.warn(`WARN: rate limited, backing off ${Math.round(waitMs / 1000)}s`);
    await sleep(waitMs);
    res = await fetch(url);
    if (res.status === 429) throw new RateLimitedError('still rate limited after backing off');
  }
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const body = (await res.json()) as { events?: unknown[] | null };
  return (body.events ?? []) as RawEvent[];
}

/**
 * Requests each planned round from eventsround.php (the free tier caps the
 * season and day endpoints at a handful of events, but returns full rounds).
 * The result holds an entry per round that answered, keyed by roundKey; an
 * empty array means the round has no fixtures yet. A failed round is logged
 * and left out, so the caller keeps its cached copy. If the API is still
 * rate limiting after one backoff, the rest of the plan waits for the next run.
 */
export async function fetchRounds(plan: RoundRef[], season: string): Promise<Map<string, Fixture[]>> {
  const key = process.env.THESPORTSDB_KEY ?? '123';
  const delayMs = Number(process.env.FETCH_DELAY_MS ?? 2500);
  const base = `https://www.thesportsdb.com/api/v1/json/${key}`;
  const results = new Map<string, Fixture[]>();

  for (const [i, { competition, round }] of plan.entries()) {
    if (i > 0) await sleep(delayMs);
    const url = `${base}/eventsround.php?id=${LEAGUE_IDS[competition]}&r=${round}&s=${season}`;
    try {
      const events = dedupeEvents(await getEvents(url));
      results.set(roundKey(competition, round), normalizeEvents(events, competition));
    } catch (err) {
      if (err instanceof RateLimitedError) {
        console.warn(`WARN: TheSportsDB ${err.message}; leaving ${plan.length - i} rounds for the next run`);
        break;
      }
      console.warn(`WARN: TheSportsDB ${competition} round ${round} request failed (${err})`);
    }
  }

  return results;
}

/**
 * Fetches Liverpool's upcoming fixtures across ALL competitions (cups,
 * friendlies, European games) via the team feed. The free tier returns
 * only the next handful of events, but the daily refresh keeps that
 * rolling window covering today, which is all the engine needs.
 * An empty result is legitimate (e.g. season over), not an error.
 */
export async function fetchLiverpoolFixtures(): Promise<Fixture[]> {
  const key = process.env.THESPORTSDB_KEY ?? '123';
  const url = `https://www.thesportsdb.com/api/v1/json/${key}/eventsnext.php?id=${LIVERPOOL_TEAM_ID}`;
  return normalizeTeamEvents(await getEvents(url));
}
