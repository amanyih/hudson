/**
 * Race rating: Elo for races with more than two racers. Every pair of rated
 * racers in a race is a game (the better place wins), weighted so a race
 * counts as one game however many are in it: beating stronger racers earns
 * more, losing to weaker ones costs more. Ghosts and guests are never rated.
 */
export const START_RATING = 1000;
/** Rated races before you appear on the rating board. */
export const PLACEMENT_RACES = 5;
/** New racers move faster until their rating settles. */
const PROVISIONAL_RACES = 10;
const K_PROVISIONAL = 48;
const K_SETTLED = 32;
const FLOOR = 100;

export type RatedRacer = {
  id: string;
  rating: number;
  /** Rated races before this one. */
  races: number;
  /** Place in this race (1 = best; ties share a place). */
  rank: number;
};

export const expectedScore = (rating: number, opponent: number) =>
  1 / (1 + 10 ** ((opponent - rating) / 400));

/** Each racer's rating change (whole points), by id. Fewer than two: none. */
export function ratingChanges(racers: RatedRacer[]): Map<string, number> {
  const changes = new Map<string, number>();
  if (racers.length < 2) return changes;
  const games = racers.length - 1;
  for (const me of racers) {
    let sum = 0;
    for (const other of racers) {
      if (other.id === me.id) continue;
      const actual = me.rank < other.rank ? 1 : me.rank > other.rank ? 0 : 0.5;
      sum += actual - expectedScore(me.rating, other.rating);
    }
    const k = me.races < PROVISIONAL_RACES ? K_PROVISIONAL : K_SETTLED;
    const change = Math.round((k * sum) / games) + 0; // no -0
    changes.set(me.id, Math.max(FLOOR - me.rating, change));
  }
  return changes;
}

/** Shown as "1,032 (provisional)" until it has settled. */
export const isProvisional = (races: number) => races < PROVISIONAL_RACES;
