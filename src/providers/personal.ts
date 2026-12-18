import type { PersonalHoliday } from '../engine/types';
import { nyTimeToMs } from '../lib/time';

export interface DateRange { start: string; end: string }

export interface PersonalCalendar {
  schoolTerms: DateRange[];
  vacations: Array<DateRange & { title?: string }>;
  /** Half days: YYYY-MM-DD -> dismissal time as HH:MM, New York wall clock. */
  earlyDismissals?: Record<string, string>;
  holidays: Record<string, PersonalHoliday>;
}

function inRange(date: string, range: DateRange): boolean {
  return date >= range.start && date <= range.end;
}

export function holidayFor(cal: PersonalCalendar, date: string): PersonalHoliday | null {
  return cal.holidays[date.slice(5)] ?? null;
}

export function inSchoolTerm(cal: PersonalCalendar, date: string): boolean {
  const inTerm = cal.schoolTerms.some((t) => inRange(date, t));
  const onVacation = cal.vacations.some((v) => inRange(date, v));
  return inTerm && !onVacation;
}

/** Epoch ms when school lets out early on `date`, or null when it is not a half day. */
export function earlyDismissalMs(cal: PersonalCalendar, date: string): number | null {
  const time = cal.earlyDismissals?.[date];
  if (!time) return null;
  const [hour, minute] = time.split(':').map(Number);
  return nyTimeToMs(date, hour, minute);
}
