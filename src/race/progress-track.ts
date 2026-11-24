/**
 * One racer's live progress as the server saw it.
 *
 * Clients report their caret position a few times a second. The position
 * may go back (backspace) but can't get ahead of what the speed cap allows
 * since the start, and every step back is a correction the racer made,
 * a floor for the mistakes they report at the finish.
 *
 * The sampled timeline ([ms since start, position] pairs, flattened) is kept
 * with the finish so a run can be replayed later.
 */
export class ProgressTrack {
  /** Characters of leeway on the speed cap (clock skew at the start). */
  static readonly SLACK_CHARS = 10;
  /** Keep at most one sample per this many ms… */
  static readonly SAMPLE_MS = 250;
  /** …and at most this many samples (thinned when exceeded). */
  static readonly MAX_SAMPLES = 2_400;

  position = 0;
  /** Times the caret moved back: corrections the server saw. */
  corrections = 0;
  private samples: number[] = [];
  private sampledAt = -Infinity;

  /** Records a report; returns the position accepted. */
  report(position: number, elapsedMs: number, maxWpm: number): number {
    const elapsed = Math.max(0, elapsedMs);
    const cap =
      Math.floor((maxWpm * 5 * elapsed) / 60_000) + ProgressTrack.SLACK_CHARS;
    const next = Math.max(0, Math.min(Math.floor(position), cap));
    if (next < this.position) this.corrections++;
    this.position = next;
    this.sample(elapsed, next);
    return next;
  }

  /** The finish: the whole text at the server's finish time. */
  finish(length: number, elapsedMs: number) {
    this.position = length;
    this.sample(Math.max(0, elapsedMs), length, true);
  }

  get timeline(): number[] {
    return [...this.samples];
  }

  private sample(ms: number, position: number, force = false) {
    if (!force && ms - this.sampledAt < ProgressTrack.SAMPLE_MS) {
      // Too soon for a new point: keep the latest position in the last one.
      if (this.samples.length) this.samples[this.samples.length - 1] = position;
      return;
    }
    this.samples.push(Math.round(ms), position);
    this.sampledAt = ms;
    if (this.samples.length / 2 > ProgressTrack.MAX_SAMPLES) this.thin();
  }

  /** Drops every other sample, keeping the first and the last. */
  private thin() {
    const pairs = this.samples.length / 2;
    const kept: number[] = [];
    for (let i = 0; i < pairs; i++) {
      if (i % 2 === 0 || i === pairs - 1) {
        kept.push(this.samples[i * 2], this.samples[i * 2 + 1]);
      }
    }
    this.samples = kept;
  }
}
