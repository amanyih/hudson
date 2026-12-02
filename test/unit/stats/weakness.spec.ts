import { describe, expect, it } from 'vitest';
import { rankWeakness } from '../../../src/stats/weakness';

const row = (
  key: string,
  attempts: number,
  misses: number,
  latency: number,
) => ({
  key,
  attempts,
  misses,
  latencySum: latency * (attempts - misses),
  latencyCount: attempts - misses,
});

describe('weakness model', () => {
  it('ranks slow, error-prone keys first and typical keys near 1', () => {
    const ranked = rankWeakness([
      row('a', 200, 2, 150),
      row('e', 200, 3, 160),
      row('t', 200, 2, 155),
      row('q', 200, 30, 320),
      row('z', 3, 3, 0),
    ]);
    expect(ranked[0].key).toBe('q');
    const typical = ranked.find(r => r.key === 'e');
    expect(typical!.score).toBeGreaterThan(0.8);
    expect(typical!.score).toBeLessThan(1.3);
  });

  it('distrusts keys with few samples', () => {
    const ranked = rankWeakness([
      row('a', 200, 2, 150),
      row('b', 200, 2, 150),
      row('z', 2, 2, 0),
    ]);
    const z = ranked.find(r => r.key === 'z')!;
    expect(z.confidence).toBeLessThan(0.1);
    // Unshrunk it would score ~30; low confidence keeps it near 1.
    expect(z.score).toBeLessThan(5);
  });

  it('handles empty input', () => {
    expect(rankWeakness([])).toEqual([]);
  });
});
