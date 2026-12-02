import { describe, expect, it } from 'vitest';
import { setUpApp } from '../../support/app';
import { createUser } from '../../factories/user';
import { saveResult } from '../../factories/result';

describe('GET /api/user/me', () => {
  const app = setUpApp();

  it('returns the signed-in account with settings, profile data and badges', async () => {
    const user = await createUser(app(), { name: 'Sally' });
    const me = (
      await app().http().get('/api/user/me').set(user.auth).expect(200)
    ).body.data;
    expect(me).toMatchObject({
      id: user.id,
      email: user.email,
      username: user.username,
      verified: true,
      isGuest: false,
      twoFactor: false,
      allowGhost: true,
      mutedNotifications: [],
      tourDoneAt: null,
    });
    expect(me.UserData).toMatchObject({
      displayName: 'Sally',
      xp: expect.any(Number),
      completedTests: 0,
      personalBest: 0,
    });
    expect(me.Config).toBeTruthy();
    expect(Array.isArray(me.UserAchievement)).toBe(true);
  });

  it('lists the newest badge first', async () => {
    const user = await createUser(app(), { verified: true });
    await saveResult(app(), user, { wpm: 45 });
    const badges = (await app().http().get('/api/user/me').set(user.auth)).body
      .data.UserAchievement;
    const times = badges.map((b: { createdAt: string }) =>
      Date.parse(b.createdAt),
    );
    expect(times).toEqual([...times].sort((a, b) => b - a));
    expect(badges[0].Badge).toMatchObject({
      key: expect.any(String),
      name: expect.any(String),
    });
  });

  it('counts completed tests and the personal best after practice', async () => {
    const user = await createUser(app());
    await saveResult(app(), user, { wpm: 52 });
    await saveResult(app(), user, { wpm: 61 });
    const data = (await app().http().get('/api/user/me').set(user.auth)).body
      .data.UserData;
    expect(data.completedTests).toBe(2);
    expect(data.personalBest).toBe(61);
    expect(data.timeSpent).toBeGreaterThan(0);
  });

  it('never exposes secrets or the auth subject', async () => {
    const user = await createUser(app());
    const me = (await app().http().get('/api/user/me').set(user.auth)).body
      .data;
    for (const key of [
      'passwordHash',
      'betterAuthSubject',
      'googleId',
      'badges',
    ]) {
      expect(me).not.toHaveProperty(key);
    }
  });
});

describe('GET /api/user/me/badge-progress', () => {
  const app = setUpApp();

  it('reports every badge with how far along the user is', async () => {
    const user = await createUser(app());
    await saveResult(app(), user, { wpm: 42 });
    const progress = (
      await app()
        .http()
        .get('/api/user/me/badge-progress')
        .set(user.auth)
        .expect(200)
    ).body.data;
    const badges = await app().prisma.badge.findMany({ select: { key: true } });
    expect(Object.keys(progress).sort()).toEqual(badges.map(b => b.key).sort());
    expect(progress.practice_1_test).toMatchObject({
      current: 1,
      target: 1,
      earned: true,
    });
    expect(progress.practice_40_wpm).toMatchObject({ earned: true });
    expect(progress.practice_60_wpm).toMatchObject({
      current: 42,
      target: 60,
      earned: false,
      metric: 'bestWpm',
    });
  });

  it('caps progress at the target', async () => {
    const user = await createUser(app());
    await saveResult(app(), user, { wpm: 90 });
    const progress = (
      await app().http().get('/api/user/me/badge-progress').set(user.auth)
    ).body.data;
    expect(progress.practice_40_wpm).toMatchObject({ current: 40, target: 40 });
  });

  it('requires signing in', async () => {
    await app().http().get('/api/user/me/badge-progress').expect(401);
  });
});
