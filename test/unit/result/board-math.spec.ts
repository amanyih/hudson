import { describe, expect, it } from 'vitest';
import { countFaster, median } from '../../../src/result/result.service';

describe('countFaster', () => {
  const bests = [120, 100, 100, 80, 60];

  it('counts the bests strictly faster than yours', () => {
    expect(countFaster(bests, 130)).toBe(0);
    expect(countFaster(bests, 120)).toBe(0);
    expect(countFaster(bests, 110)).toBe(1);
    // Equal speeds share a rank: nobody on 100 is ahead of another 100.
    expect(countFaster(bests, 100)).toBe(1);
    expect(countFaster(bests, 99.5)).toBe(3);
    expect(countFaster(bests, 10)).toBe(5);
  });

  it('is 0 on an empty board', () => {
    expect(countFaster([], 50)).toBe(0);
  });
});

describe('median', () => {
  it('matches percentile_cont(0.5): the middle, or between the two middles', () => {
    expect(median([90])).toBe(90);
    expect(median([90, 50, 30])).toBe(50);
    expect(median([90, 70, 50, 30])).toBe(60);
    expect(median([91, 50])).toBe(70.5);
  });
});
