import { describe, expect, it } from 'vitest';
import { setUpApp } from '../../support/app';
import { createUser } from '../../factories/user';
import { saveResult } from '../../factories/result';
import { storeFinishedRace } from '../../factories/race';

/** What anyone can see on a profile: headline numbers only. */
describe('GET /api/dashboard/user/:handle', () => {
  const app = setUpApp();
  const view = (handle: string, query: object = {}) =>
    app()
      .http()
      .get(`/api/dashboard/user/${encodeURIComponent(handle)}`)
      .query(query);

  it('shows headline numbers, bests, the calendar and race totals without signing in', async () => {
    const user = await createUser(app(), { username: 'public_racer' });
    await saveResult(app(), user, { wpm: 50 });
    await saveResult(app(), user, {
      wpm: 70,
      mode: 'WORDS',
      submode: 25,
      duration: 30_000,
    });
    await storeFinishedRace(app(), user, [user]);
    const data = (await view('public_racer').expect(200)).body.data;
    expect(Object.keys(data).sort()).toEqual([
      'bests',
      'calendar',
      'kpis',
      'races',
    ]);
    expect(data.kpis).toMatchObject({
      bestWpm: 70,
      tests: 2,
      activeDays: 1,
      currentStreak: 1,
    });
    expect(data.bests.map((b: { wpm: number }) => b.wpm)).toEqual([70, 50]);
    expect(data.bests[0]).toEqual({
      mode: 'WORDS',
      submode: 25,
      language: 'english',
      wpm: 70,
      accuracy: expect.any(Number),
      at: expect.any(String),
    });
    expect(data.races.finished).toBe(1);
  });

  it('keeps key stats, timing habits, breakdowns and history private', async () => {
    const user = await createUser(app(), { username: 'private_bits' });
    await saveResult(app(), user, { keyStats: { a: [10, 1, 1000, 9] } });
    const data = (await view('private_bits')).body.data;
    for (const key of ['keys', 'hours', 'breakdowns', 'trend'])
      expect(data).not.toHaveProperty(key);
    expect(Object.keys(data.kpis).sort()).toEqual(
      [
        'activeDays',
        'avg30',
        'bestWpm',
        'currentStreak',
        'longestStreak',
        'tests',
        'timeMs',
      ].sort(),
    );
  });

  it('only lists ranked bests', async () => {
    const user = await createUser(app(), { username: 'drill_heavy' });
    await saveResult(app(), user, { wpm: 90, kind: 'drill' });
    expect((await view('drill_heavy')).body.data.bests).toEqual([]);
  });

  it('finds people by id or @username, never guests', async () => {
    const user = await createUser(app(), { username: 'find_me_now' });
    const guest = await createUser(app(), { guest: true, verified: false });
    await view(user.id).expect(200);
    await view('@Find_Me_Now').expect(200);
    await view(guest.username).expect(404);
    await view('nobody_like_this').expect(404);
  });

  it('accepts a time zone, clamped to ±14 hours', async () => {
    await createUser(app(), { username: 'tz_person' });
    await view('tz_person', { tz: 120 }).expect(200);
    await view('tz_person', { tz: 99999 }).expect(200);
    await view('tz_person', { tz: 'abc' }).expect(200);
  });
});
