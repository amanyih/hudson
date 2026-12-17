/**
 * Small-cell suppression: a group of fewer than this many people is shown
 * as "<5" (null here), so an aggregate can never point at one person.
 */
export const MIN_GROUP = 5;

/** A count of people, or null when the group is too small to show. */
export const safe = (n: number) => (n > 0 && n < MIN_GROUP ? null : n);

/** A share (0–1) of a group, or null when the group is too small. */
export const share = (part: number, whole: number) =>
  whole < MIN_GROUP ? null : Math.round((part / whole) * 1000) / 1000;

export const num = (v: unknown) =>
  v === null || v === undefined ? 0 : Number(v);
