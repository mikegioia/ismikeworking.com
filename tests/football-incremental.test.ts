import { describe, it, expect, vi, afterEach } from 'vitest';
import {
  planRounds,
  mergeRounds,
  fetchRounds,
  roundCodes,
  type Fixture,
} from '../src/providers/football';

function fx(over: Partial<Fixture> = {}): Fixture {
  return {
    competition: 'PL',
    date: '2026-12-19',
    kickoffUtc: '2026-12-19T15:00:00Z',
    home: 'Liverpool',
    away: 'Everton',
    round: '16',
    isFinal: false,
    isKnockout: false,
    ...over,
  };
}

const keys = (plan: { competition: string; round: string }[]) =>
  plan.map((p) => `${p.competition}:${p.round}`);

describe('planRounds', () => {
  const today = '2026-12-18';

  it('never plans more requests than the budget', () => {
    const plan = planRounds({ competitions: ['PL', 'CL'], cached: [], fetched: {}, today, budget: 7 });
    expect(plan).toHaveLength(7);
  });

  it('puts rounds in play around today first, nearest date first', () => {
    const cached = [
      fx({ round: '17', date: '2026-12-25' }), // today + 7
      fx({ round: '16', date: '2026-12-19' }),
      fx({ round: '15', date: '2026-12-17' }), // today - 1
      fx({ round: '14', date: '2026-12-16' }), // too old
      fx({ round: '18', date: '2026-12-26' }), // too far out
    ];
    const plan = planRounds({ competitions: ['PL'], cached, fetched: {}, today, budget: 3 });
    expect(keys(plan)).toEqual(['PL:15', 'PL:16', 'PL:17']);
  });

  it('refreshes rounds in play even when they were fetched yesterday', () => {
    const fetched = Object.fromEntries(roundCodes('PL').map((r) => [`PL:${r}`, '2026-12-17']));
    fetched['PL:3'] = '2026-12-01';
    const plan = planRounds({
      competitions: ['PL'], cached: [fx({ round: '16' })], fetched, today, budget: 2,
    });
    expect(keys(plan)).toEqual(['PL:16', 'PL:3']);
  });

  it('fills the rest of the budget with the stalest rounds across competitions', () => {
    const fetched: Record<string, string> = {};
    for (const r of roundCodes('PL')) fetched[`PL:${r}`] = '2026-12-10';
    for (const r of roundCodes('CL')) fetched[`CL:${r}`] = '2026-12-10';
    fetched['PL:30'] = '2026-12-02';
    fetched['CL:125'] = '2026-12-01';
    delete fetched['CL:7']; // never fetched beats any date
    const plan = planRounds({ competitions: ['PL', 'CL'], cached: [], fetched, today, budget: 3 });
    expect(keys(plan)).toEqual(['CL:7', 'CL:125', 'PL:30']);
  });

  it('among equally stale rounds, prefers ones missing from the cache', () => {
    const cached = roundCodes('PL')
      .filter((r) => r !== '24')
      .map((r) => fx({ round: r, date: '2026-09-01' }));
    const plan = planRounds({ competitions: ['PL'], cached, fetched: {}, today, budget: 1 });
    expect(keys(plan)).toEqual(['PL:24']);
  });
});

describe('mergeRounds', () => {
  it('replaces a refreshed round wholesale and keeps the others', () => {
    const cached = [
      fx({ round: '15', date: '2026-12-12', home: 'Arsenal', away: 'Chelsea' }),
      fx({ round: '16', date: '2026-12-19', home: 'Liverpool', away: 'Everton' }),
      fx({ round: '16', date: '2026-12-19', home: 'Fulham', away: 'Wolves' }),
    ];
    const merged = mergeRounds(cached, new Map([
      ['16', [fx({ round: '16', date: '2026-12-20', home: 'Liverpool', away: 'Everton' })]],
    ]));
    expect(merged).toEqual([
      fx({ round: '15', date: '2026-12-12', home: 'Arsenal', away: 'Chelsea' }),
      fx({ round: '16', date: '2026-12-20', home: 'Liverpool', away: 'Everton' }),
    ]);
  });

  it('keeps the cached round when the refresh came back empty', () => {
    const cached = [fx({ round: '16' })];
    expect(mergeRounds(cached, new Map([['16', []]]))).toEqual(cached);
  });

  it('adds rounds that were not cached and sorts by date', () => {
    const merged = mergeRounds(
      [fx({ round: '16', date: '2026-12-19' })],
      new Map([['13', [fx({ round: '13', date: '2026-12-02', home: 'Leeds United' })]]])
    );
    expect(merged.map((f) => f.round)).toEqual(['13', '16']);
  });
});

describe('fetchRounds', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  const event = (round: string) => ({
    idEvent: `e${round}`, strHomeTeam: 'Liverpool', strAwayTeam: 'Everton',
    dateEvent: '2026-12-19', strTimestamp: '2026-12-19T15:00:00', intRound: round,
  });
  const ok = (events: unknown[] | null) =>
    new Response(JSON.stringify({ events }), { status: 200 });
  const limited = () => new Response('rate limited', { status: 429, headers: { 'retry-after': '0' } });
  const plan = (...rounds: string[]) => rounds.map((round) => ({ competition: 'PL' as const, round }));

  it('makes exactly one request per planned round', async () => {
    vi.stubEnv('FETCH_DELAY_MS', '0');
    const fetchMock = vi.fn(async (url: string) => ok([event(new URL(url).searchParams.get('r')!)]));
    vi.stubGlobal('fetch', fetchMock);

    const results = await fetchRounds(plan('16', '17'), '2026-2027');

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(String(fetchMock.mock.calls[0][0])).toContain('eventsround.php?id=4328&r=16&s=2026-2027');
    expect([...results.keys()]).toEqual(['PL:16', 'PL:17']);
    expect(results.get('PL:16')![0]).toMatchObject({ competition: 'PL', round: '16', home: 'Liverpool' });
  });

  it('records an empty round as fetched and skips a round that errors', async () => {
    vi.stubEnv('FETCH_DELAY_MS', '0');
    vi.stubGlobal('fetch', vi.fn()
      .mockResolvedValueOnce(ok(null))
      .mockResolvedValueOnce(new Response('boom', { status: 500 }))
      .mockResolvedValueOnce(ok([event('18')])));

    const results = await fetchRounds(plan('16', '17', '18'), '2026-2027');

    expect(results.get('PL:16')).toEqual([]);
    expect(results.has('PL:17')).toBe(false);
    expect(results.get('PL:18')).toHaveLength(1);
  });

  it('waits out a 429 using Retry-After and retries the same round once', async () => {
    vi.stubEnv('FETCH_DELAY_MS', '0');
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(limited())
      .mockResolvedValueOnce(ok([event('16')]))
      .mockResolvedValueOnce(ok([event('17')]));
    vi.stubGlobal('fetch', fetchMock);

    const results = await fetchRounds(plan('16', '17'), '2026-2027');

    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect([...results.keys()]).toEqual(['PL:16', 'PL:17']);
  });

  it('stops the run when still rate limited after the retry', async () => {
    vi.stubEnv('FETCH_DELAY_MS', '0');
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(ok([event('16')]))
      .mockResolvedValueOnce(limited())
      .mockResolvedValueOnce(limited());
    vi.stubGlobal('fetch', fetchMock);

    const results = await fetchRounds(plan('16', '17', '18', '19'), '2026-2027');

    expect(fetchMock).toHaveBeenCalledTimes(3); // 18 and 19 are never requested
    expect([...results.keys()]).toEqual(['PL:16']);
  });
});
