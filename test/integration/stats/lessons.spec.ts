import { describe, expect, it } from 'vitest';
import { setUpApp } from '../../support/app';
import { createUser, TestUser } from '../../factories/user';

/** Lessons unlock letters one by one; progress is kept per language. */
describe('Lesson progress', () => {
  const app = setUpApp();
  const get = async (user: TestUser, language?: string) =>
    (
      await app()
        .http()
        .get('/api/stats/me/lessons')
        .query(language ? { language } : {})
        .set(user.auth)
        .expect(200)
    ).body.data;
  const save = (user: TestUser, body: object) =>
    app().http().put('/api/stats/me/lessons').set(user.auth).send(body);

  it('has nothing unlocked before the first lesson', async () => {
    expect(await get(await createUser(app()))).toEqual({
      language: 'english',
      unlocked: null,
      keys: {},
    });
  });

  it('saves and returns progress, then replaces it on the next save', async () => {
    const user = await createUser(app());
    const first = {
      language: 'english',
      unlocked: 6,
      keys: { e: [32.5, 0.97, 40] },
    };
    expect((await save(user, first).expect(200)).body.data).toEqual(first);
    const next = {
      language: 'english',
      unlocked: 7,
      keys: { e: [36, 0.98, 80], t: [20, 0.9, 12] },
    };
    await save(user, next).expect(200);
    expect(await get(user)).toEqual(next);
  });

  it('keeps each language separate', async () => {
    const user = await createUser(app());
    await save(user, { language: 'german', unlocked: 8, keys: {} }).expect(200);
    expect((await get(user, 'german')).unlocked).toBe(8);
    expect((await get(user)).unlocked).toBeNull();
  });

  it.each([
    ['an unknown language', { language: 'klingon', unlocked: 6, keys: {} }],
    ['zero letters unlocked', { language: 'english', unlocked: 0, keys: {} }],
    [
      'over 120 letters unlocked',
      { language: 'english', unlocked: 121, keys: {} },
    ],
    [
      'a key of two letters',
      { language: 'english', unlocked: 6, keys: { ab: [1, 1, 1] } },
    ],
    [
      'an accuracy over 1',
      { language: 'english', unlocked: 6, keys: { a: [30, 1.5, 4] } },
    ],
    [
      'a speed over 400',
      { language: 'english', unlocked: 6, keys: { a: [401, 1, 4] } },
    ],
    [
      'fractional presses',
      { language: 'english', unlocked: 6, keys: { a: [30, 1, 4.5] } },
    ],
    ['keys that are not a map', { language: 'english', unlocked: 6, keys: [] }],
  ])('rejects %s', async (_, body) => {
    await save(await createUser(app()), body).expect(400);
  });

  it('requires signing in', async () => {
    await app().http().get('/api/stats/me/lessons').expect(401);
  });
});
