import { describe, expect, it } from 'vitest';
import {
  compareFinishers,
  completionTimeOf,
  LATENCY_CREDIT_MS,
  rankFinishers,
  scoreFinish,
} from '../../../src/race/race-scoring';

const chars = (s: string) => Array.from(s);

describe('race scoring', () => {
  const text = chars('the quick brown fox');

  it('rewards a clean run', () => {
    const clean = scoreFinish(text, text, 0, 12_000);
    expect(clean.accuracy).toBe(100);
    expect(clean.score).toBe(clean.wpm);
  });

  it('makes mashing lose to a slower, accurate typist', () => {
    const mash = scoreFinish(text, chars('xxxxxxxxxxxxxxxxxxx'), 19, 3_000);
    const steady = scoreFinish(text, text, 1, 20_000);
    expect(mash.score).toBe(0);
    expect(steady.score).toBeGreaterThan(mash.score);
  });

  it('counts uncorrected errors even if mistakes are under-reported', () => {
    const typo = chars('the quick brown fax');
    const honest = scoreFinish(text, typo, 1, 10_000);
    const lying = scoreFinish(text, typo, 0, 10_000);
    expect(lying).toEqual(honest);
    expect(honest.accuracy).toBeLessThan(100);
  });

  it('breaks ties by accuracy, then time', () => {
    const rows = [
      { score: 50, accuracy: 90, completionTime: 10 },
      { score: 50, accuracy: 95, completionTime: 12 },
      { score: 60, accuracy: 80, completionTime: 15 },
      { score: 50, accuracy: 95, completionTime: 11 },
    ].sort(compareFinishers);
    expect(rows.map(r => r.completionTime)).toEqual([15, 11, 12, 10]);
  });
});

describe('win rules', () => {
  // Same finishers, four rules, four different winners.
  const rows = [
    { id: 'dash', wpm: 120, accuracy: 85, completionTime: 20_000, score: 0 },
    { id: 'steady', wpm: 80, accuracy: 99, completionTime: 30_000, score: 0 },
    { id: 'quick', wpm: 95, accuracy: 96, completionTime: 25_000, score: 0 },
    { id: 'careful', wpm: 60, accuracy: 100, completionTime: 40_000, score: 0 },
  ].map(r => ({ ...r, score: r.wpm * (r.accuracy / 100) ** 2 }));
  const order = (rule: Parameters<typeof rankFinishers>[0], min?: number) =>
    rankFinishers(rule, rows, min).map(r => r.id);

  it('SCORE balances speed and accuracy', () => {
    expect(order('SCORE')).toEqual(['quick', 'dash', 'steady', 'careful']);
  });
  it('FIRST_PAST_POST: first across the line at the minimum accuracy', () => {
    expect(order('FIRST_PAST_POST', 95)).toEqual([
      'quick',
      'steady',
      'careful',
      'dash', // fastest, but below 95% — ranked after
    ]);
    expect(order('FIRST_PAST_POST', 80)[0]).toBe('dash');
  });
  it('PRECISION puts accuracy first', () => {
    expect(order('PRECISION')).toEqual(['careful', 'steady', 'quick', 'dash']);
  });
  it('SPEED puts net speed first', () => {
    expect(order('SPEED')).toEqual(['dash', 'quick', 'steady', 'careful']);
  });
});

describe('finish time', () => {
  it("uses the racer's own time when it is within the latency window", () => {
    expect(completionTimeOf(30_250, 30_000)).toBe(30_000);
  });

  it("never takes more than the window off the server's time", () => {
    expect(completionTimeOf(30_000, 10_000)).toBe(30_000 - LATENCY_CREDIT_MS);
  });

  it('never lets a racer claim more time than the server saw', () => {
    expect(completionTimeOf(30_000, 45_000)).toBe(30_000);
  });

  it("falls back to the server's time without a usable client time", () => {
    expect(completionTimeOf(30_000)).toBe(30_000);
    expect(completionTimeOf(30_000, Number.NaN)).toBe(30_000);
    expect(completionTimeOf(0, 0)).toBe(1);
  });
});
