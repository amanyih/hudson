/**
 * How races are won.
 *
 * Racers may leave mistakes behind (like practice), so raw speed alone can't
 * decide: mashing keys would win. Each finisher gets a score:
 *
 *   net WPM   = correctly typed characters ÷ 5 ÷ minutes
 *   accuracy  = correct characters ÷ (characters + mistakes made)
 *   score     = net WPM × accuracy²
 *
 * Accuracy is squared so every mistake costs more than it saves. Ties go to
 * higher accuracy, then the faster finish. Racers who didn't finish rank
 * after every finisher, by how far they got.
 */
export type RaceScore = {
  wpm: number;
  accuracy: number;
  score: number;
  correct: number;
};

export function scoreFinish(
  target: string[],
  typed: string[],
  mistakes: number,
  completionMs: number,
): RaceScore {
  const correct = target.filter((char, i) => typed[i] === char).length;
  const minutes = Math.max(1, completionMs) / 60_000;
  const wpm = correct / 5 / minutes;
  // Wrong characters left in the text count as mistakes even if unreported.
  const leftWrong = target.length - correct;
  const made = Math.max(mistakes, leftWrong);
  const accuracy = target.length ? correct / (target.length + made) : 0;
  return {
    wpm: round(wpm),
    accuracy: round(accuracy * 100),
    score: round(wpm * accuracy * accuracy),
    correct,
  };
}

/**
 * Most network delay a racer's own finish time can take off the server's.
 * The server hears about a finish after the racer saw GO late and their last
 * key travelled back, so its own clock overstates the time by about one round
 * trip. Within this window the racer's measurement wins; beyond it the
 * server's stands, so a doctored time gains at most this much.
 */
export const LATENCY_CREDIT_MS = 1_000;

/** The time a finish counts with: see LATENCY_CREDIT_MS. */
export function completionTimeOf(serverMs: number, clientMs?: number) {
  const server = Math.max(1, Math.round(serverMs));
  if (clientMs === undefined || !Number.isFinite(clientMs)) return server;
  return Math.max(
    1,
    Math.min(
      server,
      Math.max(server - LATENCY_CREDIT_MS, Math.round(clientMs)),
    ),
  );
}

export type Rankable = {
  score: number;
  accuracy: number;
  completionTime: number;
};

/** Best first: score, then accuracy, then the faster finish. */
export function compareFinishers(a: Rankable, b: Rankable) {
  return (
    b.score - a.score ||
    b.accuracy - a.accuracy ||
    a.completionTime - b.completionTime
  );
}

export type WinRuleId = 'SCORE' | 'FIRST_PAST_POST' | 'PRECISION' | 'SPEED';

/**
 * Orders finishers (best first) under a race's win rule:
 *
 * - SCORE: net WPM × accuracy² (the default; see above).
 * - FIRST_PAST_POST: first across the line wins, but only at or above
 *   `minAccuracy`; finishers below it rank after everyone who made it, by
 *   score.
 * - PRECISION: accuracy first, then net WPM, then the faster finish.
 * - SPEED: net WPM first, then accuracy.
 */
export function rankFinishers<T extends Rankable & { wpm: number }>(
  rule: WinRuleId,
  rows: T[],
  minAccuracy = 90,
): T[] {
  const sorted = [...rows];
  switch (rule) {
    case 'FIRST_PAST_POST': {
      const clean = sorted
        .filter(r => r.accuracy >= minAccuracy)
        .sort((a, b) => a.completionTime - b.completionTime);
      const sloppy = sorted
        .filter(r => r.accuracy < minAccuracy)
        .sort(compareFinishers);
      return [...clean, ...sloppy];
    }
    case 'PRECISION':
      return sorted.sort(
        (a, b) =>
          b.accuracy - a.accuracy ||
          b.wpm - a.wpm ||
          a.completionTime - b.completionTime,
      );
    case 'SPEED':
      return sorted.sort(
        (a, b) =>
          b.wpm - a.wpm ||
          b.accuracy - a.accuracy ||
          a.completionTime - b.completionTime,
      );
    default:
      return sorted.sort(compareFinishers);
  }
}

function round(value: number) {
  return Math.round(value * 100) / 100;
}
