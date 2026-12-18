import type { Rule } from '../types';
import { HOUR_MS } from '../../lib/time';

/**
 * One of these headlines a school day, rotating day by day. Keep the pool
 * size coprime with 7 so a given weekday is not stuck on one line.
 */
export const SCHOOL_REASONS = [
  'Mike is at school molding young minds.',
  'Mike is at school programming the next generation.',
  'Mike is at school staring off into space.',
  'Mike is at school trying to get children to listen.',
  'Mike is at school herding cats.',
  'Mike is at school hiding in the STEM lab.',
  'Mike is at school watching a 3D print.',
  'Mike is at school explaining the difference between = and ==.',
  'Mike is at school untangling a bin of jumper wires.',
  'Mike is at school rebooting a Chromebook for the fourth time.',
];

/** Whole days since the epoch; the noon offset keeps DST shifts from moving the boundary. */
function dayIndex(dayStartMs: number): number {
  return Math.floor((dayStartMs + 12 * HOUR_MS) / (24 * HOUR_MS));
}

export function schoolReason(dayStartMs: number): string {
  return SCHOOL_REASONS[dayIndex(dayStartMs) % SCHOOL_REASONS.length];
}

export const schoolRule: Rule = (brief) => {
  if (!brief.schoolDay) return [];
  const at = (h: number) => brief.dayStartMs + h * HOUR_MS;

  return [
    {
      id: 'teaching',
      label: 'Teaching',
      weight: -40,
      confidence: 1,
      window: { startMs: at(7.5), endMs: brief.earlyDismissalMs ?? at(15.5) },
      reason: schoolReason(brief.dayStartMs),
    },
  ];
};
