/**
 * Daily streaks from the set of days (YYYY-MM-DD, UTC) someone played.
 * A streak stays alive through the day after the last play, so it only
 * breaks once a whole day is missed.
 */
const DAY_MS = 24 * 60 * 60 * 1000;
const dayNumber = (date: string) =>
  Math.round(new Date(`${date}T00:00:00.000Z`).getTime() / DAY_MS);

export type DailyStreak = {
  current: number;
  best: number;
  playedToday: boolean;
  /** Days played, newest first (at most 60). */
  recent: string[];
};

export function dailyStreak(dates: string[], today: string): DailyStreak {
  const days = [...new Set(dates)]
    .filter(d => /^\d{4}-\d{2}-\d{2}$/.test(d))
    .map(dayNumber)
    .sort((a, b) => a - b);
  const now = dayNumber(today);
  let best = 0;
  let run = 0;
  let previous: number | undefined;
  for (const day of days) {
    run = previous !== undefined && day === previous + 1 ? run + 1 : 1;
    best = Math.max(best, run);
    previous = day;
  }
  const last = days[days.length - 1];
  const alive = last !== undefined && now - last <= 1;
  return {
    current: alive ? run : 0,
    best,
    playedToday: last === now,
    recent: days
      .slice(-60)
      .reverse()
      .map(d => new Date(d * DAY_MS).toISOString().slice(0, 10)),
  };
}
