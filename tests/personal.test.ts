import { describe, it, expect } from 'vitest';
import cal from '../calendar/personal.json';
import {
  earlyDismissalMs,
  holidayFor,
  inSchoolTerm,
  type PersonalCalendar,
} from '../src/providers/personal';
import { personalRule } from '../src/engine/rules/personal';
import { combine } from '../src/engine/combine';
import { nyTimeToMs } from '../src/lib/time';
import { makeBrief } from './helpers';

const calendar = cal as unknown as PersonalCalendar;

describe('personal provider', () => {
  it('finds a fixed holiday by MM-DD', () => {
    const h = holidayFor(calendar, '2026-08-20');
    expect(h?.title).toBe("Mike's Birthday");
    expect(h?.hardOverride).toBe('NO WAY');
  });

  it('returns null on a plain day', () => {
    expect(holidayFor(calendar, '2026-08-07')).toBeNull();
  });

  it('school term includes a term weekday and excludes vacations and summer', () => {
    expect(inSchoolTerm(calendar, '2026-03-10')).toBe(true);
    expect(inSchoolTerm(calendar, '2025-12-26')).toBe(false); // Christmas break
    expect(inSchoolTerm(calendar, '2026-07-15')).toBe(false); // summer
    expect(inSchoolTerm(calendar, '2026-06-12')).toBe(true);  // inclusive end
  });

  it('Christmas break 2026 runs from December 24 until school resumes on January 4', () => {
    expect(inSchoolTerm(calendar, '2026-12-23')).toBe(true); // half day, still a school day
    expect(inSchoolTerm(calendar, '2026-12-24')).toBe(false);
    expect(inSchoolTerm(calendar, '2026-12-31')).toBe(false);
    expect(inSchoolTerm(calendar, '2027-01-03')).toBe(false);
    expect(inSchoolTerm(calendar, '2027-01-04')).toBe(true);
  });

  it('knows the early dismissal on December 23, 2026 is at 10am New York time', () => {
    expect(earlyDismissalMs(calendar, '2026-12-23')).toBe(nyTimeToMs('2026-12-23', 10, 0));
  });

  it('has no early dismissal on an ordinary day', () => {
    expect(earlyDismissalMs(calendar, '2026-12-22')).toBeNull();
  });

  it('reads a dismissal time with minutes', () => {
    const cal2: PersonalCalendar = { ...calendar, earlyDismissals: { '2027-03-05': '11:30' } };
    expect(earlyDismissalMs(cal2, '2027-03-05')).toBe(nyTimeToMs('2027-03-05', 11, 30));
  });

  it('tolerates a calendar with no early dismissals listed', () => {
    const { earlyDismissals: _omit, ...bare } = calendar;
    expect(earlyDismissalMs(bare, '2026-12-23')).toBeNull();
  });
});

describe('personalRule', () => {
  it("Mike's birthday pins NO WAY all day", () => {
    const brief = makeBrief('2026-08-20', {
      personal: holidayFor(calendar, '2026-08-20'),
    });
    const a = combine(personalRule(brief), nyTimeToMs('2026-08-20', 14, 0));
    expect(a.verdict.text).toBe('NO WAY');
    expect(a.headline).toContain('birthday');
  });

  it('Christmas leans positive', () => {
    const brief = makeBrief('2026-12-25', {
      personal: holidayFor(calendar, '2026-12-25'),
    });
    const a = combine(personalRule(brief), nyTimeToMs('2026-12-25', 14, 0));
    expect(a.score).toBe(25);
  });

  it('emits nothing on a plain day', () => {
    expect(personalRule(makeBrief('2026-08-07'))).toHaveLength(0);
  });
});
