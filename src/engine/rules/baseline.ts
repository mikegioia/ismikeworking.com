import type { Rule, Signal } from '../types';
import { HOUR_MS } from '../../lib/time';

export const baselineRule: Rule = (brief) => {
  const signals: Signal[] = [];
  const at = (h: number) => brief.dayStartMs + h * HOUR_MS;
  const isWeekend = brief.weekday >= 6;

  // A half day turns into a project day once school lets out.
  const halfDay = brief.schoolDay && brief.earlyDismissalMs != null;

  if (!isWeekend && (!brief.schoolDay || halfDay)) {
    // June–August out of term reads as summer; a holy day off or a December
    // break is still "no school", not summer.
    const month = Number(brief.date.slice(5, 7));
    const isSummer = !brief.inSchoolTerm && month >= 6 && month <= 8;
    const window = { startMs: Math.max(at(9), brief.earlyDismissalMs ?? 0), endMs: at(23) };
    const copy = halfDay
      ? { label: 'Early dismissal', reason: 'School let out early — the rest of the day is a project day at the desk.' }
      : isSummer
        ? { label: 'Summer break', reason: 'Summer weekday — a full project day at the desk.' }
        : { label: 'No school today', reason: 'No school today — a full project day at the desk.' };
    signals.push({
      id: 'no-school-project-day',
      ...copy,
      weight: 35,
      confidence: 1,
      window,
    });
    signals.push({
      id: 'weekday',
      label: 'Weekday',
      weight: 20,
      confidence: 1,
      window,
      reason: "It's a weekday and Mike is on the clock.",
    });
  }

  if (isWeekend) {
    signals.push({
      id: 'weekend-baseline',
      label: 'Weekend',
      weight: 10,
      confidence: 1,
      window: { startMs: at(9), endMs: at(23) },
      reason: "It's the weekend — anything can happen.",
    });
  }

  return signals;
};
