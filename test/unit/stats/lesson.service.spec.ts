import { describe, expect, it } from 'vitest';
import { currentStreak } from '../../../src/stats/lesson.service';

const d = (s: string) => new Date(`${s}T12:00:00Z`);

describe('currentStreak', () => {
  const now = d('2026-11-24');
  it('counts consecutive days ending today', () => {
    expect(
      currentStreak([d('2026-11-24'), d('2026-11-23'), d('2026-11-22')], now),
    ).toBe(3);
  });
  it('still counts a run that ended yesterday', () => {
    expect(currentStreak([d('2026-11-23'), d('2026-11-22')], now)).toBe(2);
  });
  it('stops at a gap and is 0 when the last test was days ago', () => {
    expect(currentStreak([d('2026-11-24'), d('2026-11-21')], now)).toBe(1);
    expect(currentStreak([d('2026-11-20')], now)).toBe(0);
    expect(currentStreak([], now)).toBe(0);
  });
});
