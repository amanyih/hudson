import { describe, expect, it } from 'vitest';
import { setUpApp } from '../../support/app';
import { createUser, TestUser } from '../../factories/user';
import { saveResult } from '../../factories/result';

const DAY = 24 * 60 * 60 * 1000;

describe('GET /api/stats/me/today', () => {
  const app = setUpApp();
  const today = async (user: TestUser) =>
    (await app().http().get('/api/stats/me/today').set(user.auth).expect(200))
      .body.data;
  /** A result moved back in time by whole days. */
  const resultDaysAgo = async (user: TestUser, days: number) => {
    const saved = await saveResult(app(), user);
    await app().prisma.result.update({
      where: { id: saved.id },
      data: { createdAt: new Date(Date.now() - days * DAY) },
    });
  };

  it('is zero for someone who has not typed', async () => {
    expect(await today(await createUser(app()))).toEqual({
      tests: 0,
      ms: 0,
      streak: 0,
    });
  });

  it("counts today's tests and time", async () => {
    const user = await createUser(app());
    await saveResult(app(), user, { duration: 30_000 });
    await saveResult(app(), user, {
      mode: 'TIME',
      submode: 60,
      duration: 60_000,
    });
    expect(await today(user)).toEqual({ tests: 2, ms: 90_000, streak: 1 });
  });

  it('does not count earlier days in today', async () => {
    const user = await createUser(app());
    await resultDaysAgo(user, 1);
    expect(await today(user)).toMatchObject({ tests: 0, ms: 0 });
  });

  it('counts consecutive days ending today as the streak', async () => {
    const user = await createUser(app());
    for (const days of [2, 1, 0]) await resultDaysAgo(user, days);
    expect((await today(user)).streak).toBe(3);
  });

  it('keeps a streak that ended yesterday alive', async () => {
    const user = await createUser(app());
    for (const days of [2, 1]) await resultDaysAgo(user, days);
    expect((await today(user)).streak).toBe(2);
  });

  it('breaks the streak at a missed day', async () => {
    const user = await createUser(app());
    for (const days of [4, 3, 1, 0]) await resultDaysAgo(user, days);
    expect((await today(user)).streak).toBe(2);
  });

  it('has no streak after two days off', async () => {
    const user = await createUser(app());
    await resultDaysAgo(user, 2);
    expect((await today(user)).streak).toBe(0);
  });
});
