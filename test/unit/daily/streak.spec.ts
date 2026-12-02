import { describe, expect, it } from 'vitest';
import { dailyStreak } from '../../../src/daily/streak';

describe('dailyStreak', () => {
  it('counts consecutive days up to today', () => {
    expect(
      dailyStreak(['2026-11-22', '2026-11-23', '2026-11-24'], '2026-11-24'),
    ).toMatchObject({ current: 3, best: 3, playedToday: true });
  });

  it('stays alive until a whole day is missed', () => {
    expect(
      dailyStreak(['2026-11-22', '2026-11-23'], '2026-11-24'),
    ).toMatchObject({ current: 2, playedToday: false });
    expect(
      dailyStreak(['2026-11-21', '2026-11-22'], '2026-11-24'),
    ).toMatchObject({ current: 0, best: 2 });
  });

  it('keeps the best run and ignores duplicates and junk', () => {
    const s = dailyStreak(
      [
        '2026-11-01',
        '2026-11-02',
        '2026-11-03',
        '2026-11-24',
        '2026-11-24',
        'x',
      ],
      '2026-11-24',
    );
    expect(s).toMatchObject({ current: 1, best: 3 });
    expect(s.recent[0]).toBe('2026-11-24');
  });
});
