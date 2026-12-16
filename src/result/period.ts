/**
 * Where a leaderboard period starts (UTC): the first of the month, or
 * Monday 00:00 of the week.
 */
export function periodStart(period: 'month' | 'week', now: Date): Date {
  const y = now.getUTCFullYear();
  const m = now.getUTCMonth();
  if (period === 'month') return new Date(Date.UTC(y, m, 1));
  const sinceMonday = (now.getUTCDay() + 6) % 7;
  return new Date(Date.UTC(y, m, now.getUTCDate() - sinceMonday));
}

/** When the current period ends (the next one starts). */
export function periodEnd(period: 'month' | 'week', now: Date): Date {
  const start = periodStart(period, now);
  return period === 'month'
    ? new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 1, 1))
    : new Date(start.getTime() + 7 * 86_400_000);
}
