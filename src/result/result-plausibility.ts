/**
 * Server-side checks that a practice result is internally consistent and
 * looks like a human typed it.
 *
 * The client (tmcqueen features/practice/engine/metrics.ts) derives every
 * number it sends from one list of keystrokes, so honest results satisfy
 * these identities up to rounding:
 *
 * - raw wpm      = keystrokes / 5 / minutes
 * - net wpm      ≤ correct characters / 5 / minutes, and ≤ raw
 * - accuracy     = (keystrokes − wrong keystrokes) / keystrokes, where wrong
 *                  keystrokes = incorrect + corrected (or ≤ incorrect when
 *                  nothing was corrected)
 * - keySpacing   = gaps between consecutive keystrokes, all inside the test
 * - series       = one point per started second
 *
 * Breaking an identity means the numbers were edited: the result is
 * rejected. Passing them but typing like a machine (perfectly even rhythm,
 * superhuman key gaps) gets the result flagged: it is kept for its owner but
 * never ranked.
 */

export type PlausibilityInput = {
  wpm: number;
  rawWpm: number;
  accuracy: number;
  charactersTotal: number;
  mode: string;
  submode: number;
  duration: number;
  keySpacing: number[];
  charStats?: {
    correct: number;
    incorrect: number;
    corrected: number;
    keystrokes: number;
  } | null;
  wpmSeries?: number[];
  rawSeries?: number[];
  errorSeries?: number[];
};

export type Plausibility = {
  /** Why the result is rejected, or null if its numbers are consistent. */
  rejected: string | null;
  /** Why a consistent result looks scripted (kept, never ranked). */
  flag: string | null;
};

/** The client sends at most this many key gaps. */
export const MAX_KEY_SPACING = 20_000;

/** Speeds are rounded to 2 decimals; allow that plus a little float noise. */
const SPEED_SLACK = 0.5;
const ACCURACY_SLACK = 0.5;
/** A timed test may overrun its clock by a frame or two. */
const TIME_OVERRUN_MS = 2_000;
/**
 * A key pressed in the test's last moment can land in the final text after
 * the keystroke list was cut at the clock, so the text may be a few
 * characters ahead of the keystrokes.
 */
const CUTOFF_CHARS = 3;

/** Rhythm checks need enough keys to mean anything. */
const MIN_KEYS_FOR_RHYTHM = 60;
/** Gaps longer than this are pauses, not typing (matches the client). */
const MAX_TYPING_GAP = 1_500;
/**
 * Human inter-key gaps vary a lot (coefficient of variation ~0.4–0.9, even
 * for the fastest typists). Scripts replaying a fixed delay sit near 0.
 */
const MIN_RHYTHM_CV = 0.15;
/** A median gap under 25 ms is ~480 wpm sustained: not a person. */
const MIN_MEDIAN_GAP_MS = 25;

const near = (a: number, b: number, slack: number) =>
  Math.abs(a - b) <= Math.max(slack, Math.abs(b) * 0.01);

export function checkPlausibility(r: PlausibilityInput): Plausibility {
  const reject = (reason: string): Plausibility => ({
    rejected: reason,
    flag: null,
  });
  const chars = r.charStats;
  if (!chars) return reject('missing character counts');

  const keystrokes = chars.keystrokes;
  if (keystrokes !== r.charactersTotal) {
    return reject('character totals disagree');
  }
  // Every correct character needs its own keystroke.
  if (chars.correct > keystrokes + CUTOFF_CHARS) {
    return reject('more correct characters than keystrokes');
  }

  const minutes = r.duration / 60_000;
  if (r.mode === 'TIME' && r.duration > r.submode * 1000 + TIME_OVERRUN_MS) {
    return reject('test ran longer than its clock');
  }

  // ---- speeds
  if (!near(r.rawWpm, keystrokes / 5 / minutes, SPEED_SLACK)) {
    return reject('raw speed does not match keystrokes');
  }
  const maxNet = chars.correct / 5 / minutes;
  if (r.wpm > maxNet + SPEED_SLACK + maxNet * 0.01) {
    return reject('speed exceeds correct characters');
  }
  if (r.wpm > r.rawWpm + SPEED_SLACK + CUTOFF_CHARS / 5 / minutes) {
    return reject('net speed above raw speed');
  }

  // ---- accuracy
  if (keystrokes > 0) {
    if (chars.corrected > 0) {
      const expected =
        ((keystrokes - chars.incorrect - chars.corrected) / keystrokes) * 100;
      if (!near(r.accuracy, Math.max(0, expected), ACCURACY_SLACK)) {
        return reject('accuracy does not match mistakes');
      }
    } else {
      const floor = ((keystrokes - chars.incorrect) / keystrokes) * 100;
      if (r.accuracy < floor - ACCURACY_SLACK) {
        return reject('accuracy does not match mistakes');
      }
    }
  } else if (r.wpm > 0 || r.accuracy > 0) {
    return reject('speed without keystrokes');
  }

  // ---- key timings
  const gaps = r.keySpacing;
  const expectedGaps = Math.min(Math.max(0, keystrokes - 1), MAX_KEY_SPACING);
  if (gaps.length !== expectedGaps) {
    return reject('key timings do not match keystrokes');
  }
  let total = 0;
  for (const gap of gaps) {
    if (!(gap >= 0)) return reject('negative key timing');
    total += gap;
  }
  // Gaps may be rounded to 0.1 ms each.
  if (total > r.duration + 50 + gaps.length * 0.05) {
    return reject('key timings outlast the test');
  }

  // ---- per-second series (older clients sent none)
  const seconds = Math.max(1, Math.ceil(r.duration / 1000));
  for (const series of [r.wpmSeries, r.rawSeries, r.errorSeries]) {
    if (series?.length && series.length !== seconds) {
      return reject('per-second series do not match the duration');
    }
  }
  if (r.errorSeries?.length) {
    const errors = r.errorSeries.reduce((a, b) => a + b, 0);
    if (errors > keystrokes) return reject('more errors than keystrokes');
  }
  if (r.rawSeries?.length) {
    // Each point is that second's keystrokes as a speed; add them back up.
    let typed = 0;
    r.rawSeries.forEach((raw, i) => {
      const length = Math.max(1, Math.min(1000, r.duration - i * 1000));
      typed += (raw * 5 * length) / 60_000;
    });
    if (!near(typed, keystrokes, 3)) {
      return reject('per-second speeds do not add up to keystrokes');
    }
  }

  return { rejected: null, flag: rhythmFlag(gaps) };
}

/** Why a result's rhythm looks scripted, or null if it looks human. */
export function rhythmFlag(gaps: number[]): string | null {
  const typing = gaps.filter(g => g > 0 && g <= MAX_TYPING_GAP);
  if (typing.length < MIN_KEYS_FOR_RHYTHM) return null;

  const sorted = [...typing].sort((a, b) => a - b);
  const median = sorted[Math.floor(sorted.length / 2)];
  if (median < MIN_MEDIAN_GAP_MS) return 'superhuman key gaps';

  const mean = typing.reduce((a, b) => a + b, 0) / typing.length;
  const variance =
    typing.reduce((a, b) => a + (b - mean) ** 2, 0) / typing.length;
  if (Math.sqrt(variance) / mean < MIN_RHYTHM_CV) return 'mechanical rhythm';
  return null;
}
