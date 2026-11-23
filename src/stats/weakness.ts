/**
 * The weakness model behind Smart practice: how much a key (or letter pair)
 * slows you down or trips you up compared with your other keys.
 *
 *   w = 0.6 · errorRate / median(errorRate) + 0.4 · latency / median(latency)
 *
 * A key exactly as good as your typical key scores 1; higher is weaker. The
 * score is pulled toward 1 by confidence n / (n + 20), so a key seen a few
 * times can't dominate.
 */
export type CountRow = {
  key: string;
  attempts: number;
  misses: number;
  latencySum: number;
  latencyCount: number;
};

export type Weakness = {
  key: string;
  score: number;
  confidence: number;
  errorRate: number;
  avgLatency: number | null;
  attempts: number;
};

const ERROR_FLOOR = 0.01;

function median(values: number[]) {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

export function rankWeakness(rows: CountRow[]): Weakness[] {
  const seen = rows.filter(r => r.attempts > 0);
  const errorRates = seen.map(r => r.misses / r.attempts);
  const latencies = seen
    .filter(r => r.latencyCount > 0)
    .map(r => r.latencySum / r.latencyCount);
  const medError = median(errorRates) + ERROR_FLOOR;
  const medLatency = median(latencies);

  return seen
    .map(r => {
      const errorRate = r.misses / r.attempts;
      const avgLatency = r.latencyCount ? r.latencySum / r.latencyCount : null;
      const errorPart = (errorRate + ERROR_FLOOR) / medError;
      const speedPart =
        avgLatency !== null && medLatency > 0 ? avgLatency / medLatency : 1;
      const raw = 0.6 * errorPart + 0.4 * speedPart;
      const confidence = r.attempts / (r.attempts + 20);
      return {
        key: r.key,
        score: round(1 + confidence * (raw - 1)),
        confidence: round(confidence),
        errorRate: round(errorRate),
        avgLatency: avgLatency === null ? null : Math.round(avgLatency),
        attempts: r.attempts,
      };
    })
    .sort((a, b) => b.score - a.score);
}

function round(n: number) {
  return Math.round(n * 1000) / 1000;
}
