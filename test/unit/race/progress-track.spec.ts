import { describe, expect, it } from 'vitest';
import { ProgressTrack } from '../../../src/race/progress-track';

const MAX_WPM = 350; // ≈ 29 characters a second

describe('ProgressTrack', () => {
  it('accepts believable progress', () => {
    const t = new ProgressTrack();
    expect(t.report(10, 1_000, MAX_WPM)).toBe(10);
    expect(t.report(25, 2_000, MAX_WPM)).toBe(25);
    expect(t.corrections).toBe(0);
  });

  it('caps jumps ahead of the speed limit', () => {
    const t = new ProgressTrack();
    // 1 s in, 350 wpm allows ~29 chars (+10 slack), not 500.
    expect(t.report(500, 1_000, MAX_WPM)).toBe(39);
    expect(t.report(-3, 1_200, MAX_WPM)).toBe(0);
  });

  it('counts steps back as corrections', () => {
    const t = new ProgressTrack();
    t.report(12, 1_000, MAX_WPM);
    t.report(10, 1_300, MAX_WPM);
    t.report(14, 1_600, MAX_WPM);
    t.report(13, 1_900, MAX_WPM);
    expect(t.corrections).toBe(2);
  });

  it('samples a timeline, ending at the finish', () => {
    const t = new ProgressTrack();
    t.report(5, 300, MAX_WPM);
    t.report(6, 400, MAX_WPM); // within 250 ms: folds into the last sample
    t.report(12, 700, MAX_WPM);
    t.finish(20, 1_000);
    expect(t.timeline).toEqual([300, 6, 700, 12, 1000, 20]);
  });

  it('thins long timelines but keeps the ends', () => {
    const t = new ProgressTrack();
    const n = ProgressTrack.MAX_SAMPLES * 3;
    for (let i = 1; i <= n; i++) t.report(i, i * 300, MAX_WPM);
    t.finish(n + 1, (n + 1) * 300);
    const timeline = t.timeline;
    expect(timeline.length / 2).toBeLessThanOrEqual(ProgressTrack.MAX_SAMPLES);
    expect(timeline.slice(0, 2)).toEqual([300, 1]);
    expect(timeline.slice(-2)).toEqual([(n + 1) * 300, n + 1]);
  });
});
