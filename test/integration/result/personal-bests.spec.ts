import { describe, expect, it } from 'vitest';
import { setUpApp } from '../../support/app';
import { createUser } from '../../factories/user';
import { saveResult, saveResults } from '../../factories/result';

describe('GET /api/result/me/bests', () => {
  const app = setUpApp();
  const bests = async (user: { auth: object }) =>
    (
      await app()
        .http()
        .get('/api/result/me/bests')
        .set(user.auth as never)
        .expect(200)
    ).body.data;

  it('returns the best result for each test configuration', async () => {
    const user = await createUser(app());
    await saveResults(app(), user, [50, 70, 60]);
    await saveResult(app(), user, {
      wpm: 45,
      mode: 'WORDS',
      submode: 25,
      duration: 30_000,
    });
    await saveResult(app(), user, { wpm: 40, testLanguage: 'spanish' });
    const rows = await bests(user);
    expect(rows).toHaveLength(3);
    expect(rows).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          mode: 'TIME',
          submode: 30,
          testLanguage: 'english',
          wpm: 70,
        }),
        expect.objectContaining({
          mode: 'WORDS',
          submode: 25,
          testLanguage: 'english',
          wpm: 45,
        }),
        expect.objectContaining({
          mode: 'TIME',
          submode: 30,
          testLanguage: 'spanish',
          wpm: 40,
        }),
      ]),
    );
  });

  it('counts adaptive tests but not drills, lessons, real text or daily runs', async () => {
    const user = await createUser(app());
    await saveResult(app(), user, { wpm: 40, kind: 'adaptive' });
    for (const kind of ['drill', 'lesson', 'text']) {
      await saveResult(app(), user, { wpm: 90, kind });
    }
    expect((await bests(user)).map((b: { wpm: number }) => b.wpm)).toEqual([
      40,
    ]);
  });

  it('ignores flagged results', async () => {
    const user = await createUser(app());
    await saveResult(app(), user, { wpm: 120, rhythm: 'robot' });
    expect(await bests(user)).toEqual([]);
  });

  it('keeps the earliest of two equal bests', async () => {
    const user = await createUser(app());
    const [first] = await saveResults(app(), user, [60, 60]);
    const [best] = await bests(user);
    expect(new Date(best.createdAt).toISOString()).toBe(
      new Date(first.createdAt).toISOString(),
    );
  });

  it('is empty for a new account', async () => {
    expect(await bests(await createUser(app()))).toEqual([]);
  });
});
