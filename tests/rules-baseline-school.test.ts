import { describe, it, expect } from 'vitest';
import { baselineRule } from '../src/engine/rules/baseline';
import { schoolRule, SCHOOL_REASONS } from '../src/engine/rules/school';
import { combine } from '../src/engine/combine';
import { nyTimeToMs } from '../src/lib/time';
import { makeBrief } from './helpers';

describe('baselineRule', () => {
  it('non-school weekday daytime is a full Yes: project day + weekday bonus', () => {
    const brief = makeBrief('2026-08-07');
    const a = combine(baselineRule(brief), nyTimeToMs('2026-08-07', 14, 0));
    expect(a.score).toBe(55);
    expect(a.signals.map((s) => s.id)).toEqual(['no-school-project-day', 'weekday']);
    expect(a.verdict.text).toBe('Yes.');
  });

  it('summer weekdays get the summer copy', () => {
    const brief = makeBrief('2026-08-07'); // August, out of term
    const a = combine(baselineRule(brief), nyTimeToMs('2026-08-07', 14, 0));
    const projectDay = a.signals.find((s) => s.id === 'no-school-project-day')!;
    expect(projectDay.label).toBe('Summer break');
    expect(projectDay.reason).toBe('Summer weekday — a full project day at the desk.');
  });

  it('non-summer no-school weekdays keep the no-school copy', () => {
    // Christmas break: not in term, but December is not summer
    const brief = makeBrief('2025-12-29');
    const a = combine(baselineRule(brief), nyTimeToMs('2025-12-29', 14, 0));
    const projectDay = a.signals.find((s) => s.id === 'no-school-project-day')!;
    expect(projectDay.label).toBe('No school today');
    expect(projectDay.reason).toBe('No school today — a full project day at the desk.');
  });

  it('weekend daytime is a weak yes', () => {
    const brief = makeBrief('2026-08-08');
    const a = combine(baselineRule(brief), nyTimeToMs('2026-08-08', 14, 0));
    expect(a.score).toBe(10);
  });

  it('emits no time-of-day signals: nothing fires outside the daytime window', () => {
    const brief = makeBrief('2026-08-08');
    expect(combine(baselineRule(brief), nyTimeToMs('2026-08-08', 3, 0)).signals).toHaveLength(0);
    expect(combine(baselineRule(brief), nyTimeToMs('2026-08-08', 23, 30)).signals).toHaveLength(0);
  });

  it('emits nothing extra on a school day daytime', () => {
    const brief = makeBrief('2026-03-10', { inSchoolTerm: true, schoolDay: true });
    const a = combine(baselineRule(brief), nyTimeToMs('2026-03-10', 14, 0));
    expect(a.signals).toHaveLength(0);
  });
});

describe('early dismissal', () => {
  const D = '2026-12-23'; // Wednesday, out at 10am
  const brief = makeBrief(D, {
    inSchoolTerm: true,
    schoolDay: true,
    earlyDismissalMs: nyTimeToMs(D, 10, 0),
  });

  it('teaching still counts before dismissal', () => {
    const a = combine(schoolRule(brief), nyTimeToMs(D, 9, 30));
    expect(a.signals.map((s) => s.id)).toEqual(['teaching']);
  });

  it('teaching stops at dismissal', () => {
    expect(combine(schoolRule(brief), nyTimeToMs(D, 10, 0)).signals).toHaveLength(0);
  });

  it('the rest of the day is a project day, same weight as a day off', () => {
    const a = combine(baselineRule(brief), nyTimeToMs(D, 12, 0));
    expect(a.signals.map((s) => s.id)).toEqual(['no-school-project-day', 'weekday']);
    expect(a.score).toBe(55);
  });

  it('the project day says school let out early', () => {
    const projectDay = baselineRule(brief).find((s) => s.id === 'no-school-project-day')!;
    expect(projectDay.label).toBe('Early dismissal');
    expect(projectDay.reason).toBe('School let out early — the rest of the day is a project day at the desk.');
  });

  it('the project day does not start before dismissal', () => {
    expect(combine(baselineRule(brief), nyTimeToMs(D, 9, 30)).signals).toHaveLength(0);
  });

  it('a dismissal before 9am still starts the project day at 9am', () => {
    const early = makeBrief(D, {
      inSchoolTerm: true, schoolDay: true, earlyDismissalMs: nyTimeToMs(D, 8, 0),
    });
    expect(combine(baselineRule(early), nyTimeToMs(D, 8, 30)).signals).toHaveLength(0);
    expect(combine(baselineRule(early), nyTimeToMs(D, 9, 0)).score).toBe(55);
  });
});

describe('schoolRule', () => {
  const brief = makeBrief('2026-03-10', { inSchoolTerm: true, schoolDay: true }); // a Tuesday

  it('teaching hours are a plain No', () => {
    const a = combine(schoolRule(brief), nyTimeToMs('2026-03-10', 10, 0));
    expect(a.score).toBe(-40);
    expect(a.verdict.text).toBe('No');
  });

  it('emits only the teaching signal — no evening signal', () => {
    expect(schoolRule(brief).map((s) => s.id)).toEqual(['teaching']);
  });

  it('emits nothing when not a school day', () => {
    expect(schoolRule(makeBrief('2026-08-07'))).toHaveLength(0);
  });

  describe('rotating reason', () => {
    const reasonFor = (date: string) =>
      schoolRule(makeBrief(date, { inSchoolTerm: true, schoolDay: true }))[0].reason;

    it('draws from the pool and every entry starts with "Mike is at school"', () => {
      expect(SCHOOL_REASONS.length).toBeGreaterThanOrEqual(7);
      for (const r of SCHOOL_REASONS) expect(r).toMatch(/^Mike is at school .+\.$/);
      expect(SCHOOL_REASONS).toContain(reasonFor('2026-03-10'));
    });

    it('is deterministic for a given date', () => {
      expect(reasonFor('2026-03-10')).toBe(reasonFor('2026-03-10'));
    });

    it('changes from one school day to the next', () => {
      const week = ['2026-03-09', '2026-03-10', '2026-03-11', '2026-03-12', '2026-03-13'];
      const reasons = week.map(reasonFor);
      expect(new Set(reasons).size).toBe(week.length);
    });

    it('does not lock a weekday to one message across weeks', () => {
      // Pool size is coprime with 7, so the same weekday cycles through the pool.
      const mondays = ['2026-03-09', '2026-03-16', '2026-03-23', '2026-03-30'];
      expect(new Set(mondays.map(reasonFor)).size).toBeGreaterThan(1);
    });

    it('cycles through the whole pool over consecutive days', () => {
      const seen = new Set<string>();
      const start = new Date('2026-01-05T12:00:00Z');
      for (let i = 0; i < SCHOOL_REASONS.length; i++) {
        const d = new Date(start.getTime() + i * 86_400_000).toISOString().slice(0, 10);
        seen.add(reasonFor(d));
      }
      expect(seen.size).toBe(SCHOOL_REASONS.length);
    });
  });
});
