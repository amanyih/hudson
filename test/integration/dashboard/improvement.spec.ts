import { describe, expect, it } from 'vitest';
import { setUpApp } from '../../support/app';
import { createUser, TestUser } from '../../factories/user';
import { saveResult } from '../../factories/result';

/** How each key changed between your first tests and your latest. */
describe('GET /api/dashboard/me/improvement', () => {
  const app = setUpApp();
  const improvement = async (user: TestUser, language?: string) =>
    (
      await app()
        .http()
        .get('/api/dashboard/me/improvement')
        .query(language ? { language } : {})
        .set(user.auth)
        .expect(200)
    ).body.data;

  it('is null with no key history', async () => {
    expect(await improvement(await createUser(app()))).toBeNull();
  });

  it('asks for six tests before comparing', async () => {
    const user = await createUser(app());
    for (let i = 0; i < 5; i++)
      await saveResult(app(), user, { keyStats: { a: [10, 1, 1000, 9] } });
    expect(await improvement(user)).toEqual({
      language: 'english',
      tests: 5,
      needed: 6,
      keys: [],
    });
  });

  it('compares the first and latest tests (a third of the history each)', async () => {
    const user = await createUser(app());
    for (let i = 0; i < 3; i++)
      await saveResult(app(), user, {
        wpm: 40,
        keyStats: { a: [10, 5, 3000, 5] },
      });
    for (let i = 0; i < 3; i++)
      await saveResult(app(), user, {
        wpm: 60,
        keyStats: { a: [10, 1, 1500, 9] },
      });
    const data = await improvement(user);
    expect(data).toMatchObject({
      language: 'english',
      tests: 6,
      window: 2,
      wpm: { before: 40, after: 60 },
    });
    const a = data.keys.find((k: { key: string }) => k.key === 'a');
    expect(a.before.errorRate).toBe(50);
    expect(a.after.errorRate).toBe(10);
    expect(a.after.latency).toBeLessThan(a.before.latency);
  });

  it('uses your most-typed language unless one is asked for', async () => {
    const user = await createUser(app());
    for (let i = 0; i < 6; i++)
      await saveResult(app(), user, {
        testLanguage: 'italian',
        keyStats: { a: [5, 0, 500, 5] },
      });
    await saveResult(app(), user, { keyStats: { b: [5, 0, 500, 5] } });
    expect((await improvement(user)).language).toBe('italian');
    expect((await improvement(user, 'english')).tests).toBe(1);
  });

  it('ignores flagged results', async () => {
    const user = await createUser(app());
    for (let i = 0; i < 6; i++) {
      await saveResult(app(), user, {
        wpm: 120,
        rhythm: 'robot',
        keyStats: { a: [5, 0, 500, 5] },
      });
    }
    expect((await improvement(user)).tests).toBe(0);
  });
});
