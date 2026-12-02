import { describe, expect, it } from 'vitest';
import { BADGE_DEFINITIONS } from '../../../src/badge/badge.definitions';
import { longestStreak } from '../../../src/progress/progress.service';

const d = (s: string) => new Date(`${s}T00:00:00Z`);

describe('longestStreak', () => {
  it('counts consecutive calendar days', () => {
    expect(longestStreak([])).toBe(0);
    expect(longestStreak([d('2026-01-01')])).toBe(1);
    expect(
      longestStreak([
        d('2026-01-01'),
        d('2026-01-02'),
        d('2026-01-04'),
        d('2026-01-05'),
        d('2026-01-06'),
      ]),
    ).toBe(3);
  });
});

describe('badge definitions', () => {
  it('have unique keys', () => {
    const keys = BADGE_DEFINITIONS.map(b => b.key);
    expect(new Set(keys).size).toBe(keys.length);
    expect(keys.length).toBeGreaterThanOrEqual(45);
  });
});
