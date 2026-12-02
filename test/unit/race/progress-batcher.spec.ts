import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ProgressBatcher,
  ProgressUpdate,
} from '../../../src/race/progress-batcher';

describe('ProgressBatcher', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('sends one batch per interval with the latest position per racer', () => {
    const sent: [string, ProgressUpdate[]][] = [];
    const batcher = new ProgressBatcher((id, u) => sent.push([id, u]), 150);
    for (let i = 0; i < 50; i++) {
      batcher.push('r1', { userId: `u${i}`, position: 1, wpm: 10 });
      batcher.push('r1', { userId: `u${i}`, position: 2, wpm: 20 });
    }
    batcher.push('r2', { userId: 'x', position: 5, wpm: 50 });
    expect(sent).toHaveLength(0);
    vi.advanceTimersByTime(150);
    expect(sent).toHaveLength(2);
    const [, r1] = sent.find(([id]) => id === 'r1')!;
    expect(r1).toHaveLength(50);
    expect(r1.every(u => u.position === 2 && u.wpm === 20)).toBe(true);
    // Nothing new, nothing sent.
    vi.advanceTimersByTime(1000);
    expect(sent).toHaveLength(2);
  });

  it('flushes a race on demand and stops cleanly', () => {
    const sent: string[] = [];
    const batcher = new ProgressBatcher(id => sent.push(id), 150);
    batcher.push('r1', { userId: 'a', position: 3, wpm: 30 });
    batcher.flushRace('r1');
    expect(sent).toEqual(['r1']);
    batcher.push('r1', { userId: 'a', position: 4, wpm: 30 });
    batcher.stop();
    vi.advanceTimersByTime(500);
    expect(sent).toEqual(['r1']);
  });
});
