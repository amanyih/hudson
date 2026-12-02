/**
 * A practice result whose numbers add up the way the real client's do
 * (tmcqueen features/practice/engine/metrics.ts), so it passes the server's
 * plausibility checks. Give the headline numbers; the counts, key gaps and
 * per-second series are derived from them.
 *
 *   practiceResult({ wpm: 70 })                 // 30 s timed test at 70 wpm
 *   practiceResult({ wpm: 80, rhythm: 'robot' }) // same, typed by a script
 */
export type PracticeResultOptions = Record<string, unknown> & {
  wpm?: number;
  rawWpm?: number;
  mode?: 'TIME' | 'WORDS' | string;
  submode?: number;
  duration?: number;
  /** 'robot' types with a perfectly even rhythm (gets flagged). */
  rhythm?: 'human' | 'robot';
};

export function practiceResult(options: PracticeResultOptions = {}) {
  const { rhythm = 'human', ...overrides } = options;
  const mode = (overrides.mode as string) ?? 'TIME';
  const submode = (overrides.submode as number) ?? 30;
  const duration =
    (overrides.duration as number) ??
    (mode === 'TIME' ? submode * 1000 : 30_000);
  const wpm = (overrides.wpm as number) ?? 60;
  const minutes = duration / 60_000;

  // Correct characters enough for the speed; a few fixed mistakes on top.
  const needed = Math.ceil(wpm * 5 * minutes - 1e-9);
  let correct = needed;
  let keystrokes: number;
  if (overrides.rawWpm !== undefined) {
    keystrokes = Math.max(
      correct,
      Math.round((overrides.rawWpm as number) * 5 * minutes),
    );
  } else {
    // Smallest counts giving exactly the requested accuracy (default 96%).
    const accuracy = ((overrides.accuracy as number) ?? 96) / 100;
    while (!Number.isInteger(round6(correct / accuracy))) correct++;
    keystrokes = Math.max(correct, Math.round(correct / accuracy));
  }
  const wrong = keystrokes - correct;

  return {
    wpm,
    rawWpm: round(keystrokes / 5 / minutes),
    accuracy: keystrokes ? round((correct / keystrokes) * 100) : 0,
    charactersTotal: keystrokes,
    mode,
    submode,
    punctuation: false,
    numbers: false,
    testLanguage: 'english',
    keySpacing: gaps(keystrokes, duration, rhythm),
    keyDuration: [],
    duration,
    charStats: { correct, incorrect: 0, corrected: wrong, keystrokes },
    ...series(keystrokes, wrong, duration),
    ...withoutDerived(overrides),
  };
}

/** Overrides that would contradict the derived numbers are dropped. */
function withoutDerived(overrides: Record<string, unknown>) {
  const rest = { ...overrides };
  delete rest.rawWpm;
  delete rest.accuracy;
  return rest;
}

function gaps(keystrokes: number, duration: number, rhythm: string) {
  const count = Math.min(Math.max(0, keystrokes - 1), 20_000);
  if (!count) return [];
  const base = (duration * 0.95) / Math.max(1, keystrokes);
  // Deterministic jitter between 0.5× and 1.5× the mean gap.
  const raw = Array.from({ length: count }, (_, i) =>
    rhythm === 'robot' ? base : base * (0.5 + frac(Math.sin(i + 1) * 9973)),
  );
  const total = raw.reduce((a, b) => a + b, 0);
  const scale = Math.min(1, (duration * 0.95) / total);
  return raw.map(g => round(g * scale));
}

function series(keystrokes: number, wrong: number, duration: number) {
  const seconds = Math.max(1, Math.ceil(duration / 1000));
  const typed = Array.from({ length: seconds }, (_, i) => {
    const before = Math.floor((keystrokes * i) / seconds);
    return Math.floor((keystrokes * (i + 1)) / seconds) - before;
  });
  const errors = typed.map((_, i) => (i < wrong ? 1 : 0));
  // More mistakes than seconds: put the rest in the first second.
  errors[0] += Math.max(0, wrong - seconds);
  let correctSoFar = 0;
  return {
    wpmSeries: typed.map((count, i) => {
      correctSoFar += count - errors[i];
      const elapsed = Math.min((i + 1) * 1000, duration);
      return round(correctSoFar / 5 / (elapsed / 60_000));
    }),
    rawSeries: typed.map((count, i) => {
      const length = Math.max(1, Math.min(1000, duration - i * 1000));
      return round(count / 5 / (length / 60_000));
    }),
    errorSeries: errors,
  };
}

const frac = (x: number) => x - Math.floor(x);
const round = (x: number) => Math.round(x * 100) / 100;
const round6 = (x: number) => Math.round(x * 1e6) / 1e6;
