/**
 * "Is practice working?": per-key speed and accuracy in a user's first
 * tests compared with their latest ones (same language), from the key
 * stats stored with each result.
 */

export type KeyWindow = {
  attempts: number;
  misses: number;
  latencySum: number;
  latencyCount: number;
};

export type KeyChange = {
  key: string;
  before: { latency: number | null; errorRate: number };
  after: { latency: number | null; errorRate: number };
  /** Negative = faster now. */
  latencyChange: number | null;
  /** Percentage points; negative = fewer mistakes now. */
  errorChange: number;
};

/** Keys need this many presses in both windows to be compared. */
export const MIN_ATTEMPTS = 15;
/** Fewer tests than this and there's no "before" and "after" yet. */
export const MIN_TESTS = 6;

/** Tests in each window: a third of the history, at most 10. */
export function windowSize(total: number) {
  return Math.min(10, Math.floor(total / 3));
}

const summary = (w: KeyWindow) => ({
  latency: w.latencyCount ? Math.round(w.latencySum / w.latencyCount) : null,
  errorRate: w.attempts ? Math.round((w.misses / w.attempts) * 1000) / 10 : 0,
});

export function compareKeys(
  before: Map<string, KeyWindow>,
  after: Map<string, KeyWindow>,
): KeyChange[] {
  const changes: KeyChange[] = [];
  for (const [key, b] of before) {
    const a = after.get(key);
    if (!a || b.attempts < MIN_ATTEMPTS || a.attempts < MIN_ATTEMPTS) continue;
    const sb = summary(b);
    const sa = summary(a);
    changes.push({
      key,
      before: sb,
      after: sa,
      latencyChange:
        sb.latency !== null && sa.latency !== null
          ? sa.latency - sb.latency
          : null,
      errorChange: Math.round((sa.errorRate - sb.errorRate) * 10) / 10,
    });
  }
  return changes;
}
