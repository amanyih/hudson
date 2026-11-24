/**
 * Ghosts: replays of real runs that fill a quick race so nobody waits alone.
 *
 * A ghost is always a recording of a real person's typing (a finished race's
 * server-observed timeline, or a ranked practice test's key timings), shown
 * as a ghost and never as a live racer. Ghosts never get a RaceResult, so
 * they can't win, earn badges or count as racers.
 *
 * A recording is a pace curve: characters typed against time. A race text of
 * a different length is covered by following the curve and, past its end,
 * carrying on at the run's average speed.
 */
export type Ghost = {
  /** "ghost-…", never a user id. */
  id: string;
  /** Whose run this is (public profile names only). */
  username: string;
  displayName: string;
  avatar: string;
  /** Where the recording came from. */
  source: 'race' | 'practice';
  /** [ms since start, characters typed] pairs, flattened, ms ascending. */
  samples: number[];
  /** Accuracy of the recorded run (0–100), used to score the ghost. */
  accuracy?: number;
  /** Set when the race ends: where the ghost placed (never saved to a user). */
  result?: GhostResult;
};

export type GhostResult = {
  rank: number;
  wpm: number;
  accuracy: number;
  score: number;
  /** ms to finish, or null if the race ended first. */
  completionTime: number | null;
};

/** Accuracy for ghosts recorded before accuracy was kept. */
export const DEFAULT_GHOST_ACCURACY = 96;

const SAMPLE_MS = 250;

/** A finished race's timeline is already a pace curve (caret position). */
export function curveFromRace(timeline: number[]): number[] | null {
  if (timeline.length < 4) return null;
  return [0, 0, ...timeline];
}

/**
 * A practice test's key gaps as a pace curve: one key per gap, scaled to net
 * characters (wpm/raw) so the ghost's speed matches the test's net wpm.
 */
export function curveFromPractice(
  keySpacing: number[],
  wpm: number,
  rawWpm: number,
): number[] | null {
  if (keySpacing.length < 30 || wpm <= 0 || rawWpm <= 0) return null;
  const net = Math.min(1, wpm / rawWpm);
  const samples = [0, 0];
  let ms = 0;
  let lastSample = 0;
  keySpacing.forEach((gap, i) => {
    ms += Math.max(0, gap);
    if (ms - lastSample >= SAMPLE_MS || i === keySpacing.length - 1) {
      samples.push(Math.round(ms), Math.round((i + 2) * net * 100) / 100);
      lastSample = ms;
    }
  });
  return samples;
}

/** Characters a ghost has typed `elapsedMs` into the race. */
export function ghostPosition(
  ghost: Pick<Ghost, 'samples'>,
  elapsedMs: number,
  length: number,
): number {
  const s = ghost.samples;
  const pairs = s.length / 2;
  if (pairs < 2 || elapsedMs <= 0) return 0;
  const lastMs = s[s.length - 2];
  const lastChars = s[s.length - 1];
  let chars: number;
  if (elapsedMs >= lastMs) {
    // Past the recording: keep the run's average pace.
    const speed = lastMs > 0 ? lastChars / lastMs : 0;
    chars = lastChars + speed * (elapsedMs - lastMs);
  } else {
    let i = 1;
    while (i < pairs - 1 && s[i * 2] < elapsedMs) i++;
    const [t0, c0, t1, c1] = [
      s[i * 2 - 2],
      s[i * 2 - 1],
      s[i * 2],
      s[i * 2 + 1],
    ];
    chars = t1 > t0 ? c0 + ((c1 - c0) * (elapsedMs - t0)) / (t1 - t0) : c1;
  }
  return Math.max(0, Math.min(length, Math.floor(chars)));
}

/** When the ghost crosses the line (ms after the start), or null if never. */
export function ghostFinishMs(
  ghost: Pick<Ghost, 'samples'>,
  length: number,
): number | null {
  const s = ghost.samples;
  for (let i = 2; i < s.length; i += 2) {
    if (s[i + 1] >= length) {
      const [t0, c0, t1, c1] = [s[i - 2], s[i - 1], s[i], s[i + 1]];
      return Math.round(
        c1 > c0 ? t0 + ((length - c0) * (t1 - t0)) / (c1 - c0) : t1,
      );
    }
  }
  const lastMs = s[s.length - 2];
  const lastChars = s[s.length - 1];
  if (!lastMs || lastChars <= 0) return null;
  return Math.round(lastMs + (length - lastChars) / (lastChars / lastMs));
}

/** Net wpm from characters over time. */
export function ghostWpm(position: number, elapsedMs: number) {
  return elapsedMs > 0
    ? Math.round((position / 5 / (elapsedMs / 60_000)) * 100) / 100
    : 0;
}
