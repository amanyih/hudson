export type ProgressUpdate = { userId: string; position: number; wpm: number };

/**
 * Collects live progress per race and flushes it at most once per interval,
 * latest position per racer wins. With 50 racers this turns hundreds of
 * broadcasts a second into a handful.
 */
export class ProgressBatcher {
  private pending = new Map<string, Map<string, ProgressUpdate>>();
  private timers = new Map<string, ReturnType<typeof setTimeout>>();

  constructor(
    private readonly flush: (raceId: string, updates: ProgressUpdate[]) => void,
    private readonly intervalMs = 150,
  ) {}

  push(raceId: string, update: ProgressUpdate) {
    let race = this.pending.get(raceId);
    if (!race) {
      race = new Map();
      this.pending.set(raceId, race);
    }
    race.set(update.userId, update);
    if (!this.timers.has(raceId)) {
      this.timers.set(
        raceId,
        setTimeout(() => this.flushRace(raceId), this.intervalMs),
      );
    }
  }

  /** Send whatever is pending for a race now (e.g. right before results). */
  flushRace(raceId: string) {
    const timer = this.timers.get(raceId);
    if (timer) clearTimeout(timer);
    this.timers.delete(raceId);
    const race = this.pending.get(raceId);
    this.pending.delete(raceId);
    if (race?.size) this.flush(raceId, [...race.values()]);
  }

  stop() {
    for (const timer of this.timers.values()) clearTimeout(timer);
    this.timers.clear();
    this.pending.clear();
  }
}
