import { describe, expect, it } from 'vitest';
import { practiceResult } from '../../fixtures/practice-result';
import {
  checkPlausibility,
  rhythmFlag,
} from '../../../src/result/result-plausibility';

const check = (r: Record<string, unknown>) =>
  checkPlausibility(r as unknown as Parameters<typeof checkPlausibility>[0]);

describe('checkPlausibility', () => {
  it('accepts honest results of every shape', () => {
    for (const r of [
      practiceResult(),
      practiceResult({ wpm: 140, submode: 15 }),
      practiceResult({ wpm: 25, submode: 120 }),
      practiceResult({ wpm: 95, mode: 'WORDS', submode: 50, duration: 31_700 }),
      practiceResult({ wpm: 60, submode: 3600 }),
      practiceResult({ wpm: 70, duration: 30_015 }),
    ]) {
      expect(check(r)).toEqual({ rejected: null, flag: null });
    }
  });

  it('accepts a result that leaves mistakes uncorrected', () => {
    const r = practiceResult({ wpm: 60 });
    const { keystrokes } = r.charStats;
    // Two of the "fixed" mistakes were left in the text instead.
    r.charStats = { ...r.charStats, incorrect: 2, corrected: 0 };
    r.accuracy = Math.round(((keystrokes - 2) / keystrokes) * 10000) / 100;
    expect(check(r).rejected).toBeNull();
  });

  it('rejects results whose numbers were edited', () => {
    const base = practiceResult({ wpm: 60 });
    const cases: [string, Record<string, unknown>][] = [
      ['missing counts', { charStats: undefined }],
      ['inflated wpm', { wpm: 90 }],
      ['inflated raw', { rawWpm: base.rawWpm + 20 }],
      [
        'net above raw',
        {
          wpm: base.rawWpm + 5,
          charStats: { ...base.charStats, correct: base.charStats.keystrokes },
        },
      ],
      ['perfect accuracy claimed', { accuracy: 100 }],
      ['totals disagree', { charactersTotal: base.charactersTotal + 40 }],
      ['too few key gaps', { keySpacing: [120, 130] }],
      ['gaps outlast test', { keySpacing: base.keySpacing.map(g => g * 2) }],
      ['negative gap', { keySpacing: [-5, ...base.keySpacing.slice(1)] }],
      ['timed test overran', { duration: 45_000 }],
      ['series length', { wpmSeries: [60, 60, 60] }],
      ['series do not add up', { rawSeries: base.rawSeries.map(x => x * 2) }],
    ];
    for (const [name, change] of cases) {
      const verdict = check({ ...base, ...change });
      expect({ name, rejected: verdict.rejected !== null }).toEqual({
        name,
        rejected: true,
      });
    }
  });

  it('flags a perfectly even rhythm but keeps the result', () => {
    expect(check(practiceResult({ wpm: 80, rhythm: 'robot' }))).toEqual({
      rejected: null,
      flag: 'mechanical rhythm',
    });
  });
});

describe('rhythmFlag', () => {
  it('needs enough keys to judge', () => {
    expect(rhythmFlag(Array(20).fill(100))).toBeNull();
  });

  it('flags superhuman gaps', () => {
    const gaps = Array.from({ length: 200 }, (_, i) => 10 + (i % 7) * 3);
    expect(rhythmFlag(gaps)).toBe('superhuman key gaps');
  });

  it('ignores pauses when judging rhythm', () => {
    const gaps = Array.from({ length: 200 }, (_, i) =>
      i % 40 === 0 ? 3000 : 100 + (i % 2),
    );
    expect(rhythmFlag(gaps)).toBe('mechanical rhythm');
  });
});
