import { compareFinishers, scoreFinish } from './race-scoring';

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
