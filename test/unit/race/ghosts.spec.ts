import { describe, expect, it } from 'vitest';
import {
  curveFromPractice,
  curveFromRace,
  ghostFinishMs,
  ghostPosition,
  ghostWpm,
} from '../../../src/race/ghosts';

describe('ghosts', () => {
  // 10 chars/s for 3 s, from a race timeline.
  const race = { samples: curveFromRace([1000, 10, 2000, 20, 3000, 30])! };

  it('follows the recording', () => {
    expect(ghostPosition(race, 0, 100)).toBe(0);
    expect(ghostPosition(race, 500, 100)).toBe(5);
    expect(ghostPosition(race, 2500, 100)).toBe(25);
  });

  it('keeps its average pace past the end of the recording', () => {
    expect(ghostPosition(race, 5000, 100)).toBe(50);
    expect(ghostFinishMs(race, 100)).toBe(10_000);
  });

  it('stops at the end of a shorter text', () => {
    expect(ghostPosition(race, 2500, 20)).toBe(20);
    expect(ghostFinishMs(race, 20)).toBe(2000);
    expect(ghostFinishMs(race, 15)).toBe(1500);
  });

  it('turns practice key gaps into a net-speed curve', () => {
    // 100 ms per key = 120 raw wpm; 90 net wpm → 0.75 net chars per key.
    const samples = curveFromPractice(Array(299).fill(100), 90, 120)!;
    const ghost = { samples };
    const at = ghostPosition(ghost, 20_000, 1000);
    expect(ghostWpm(at, 20_000)).toBeGreaterThan(85);
    expect(ghostWpm(at, 20_000)).toBeLessThan(95);
  });

  it('rejects recordings too short to replay', () => {
    expect(curveFromRace([100, 1])).toBeNull();
    expect(curveFromPractice([100, 100], 60, 60)).toBeNull();
  });
});
