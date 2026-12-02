import { describe, expect, it } from 'vitest';
import { setUpApp } from '../../support/app';
import { createUser, TestUser } from '../../factories/user';
import { saveResult, saveResults } from '../../factories/result';
import { storeFinishedRace } from '../../factories/race';

describe('History', () => {
  const app = setUpApp();
  const history = async (user: TestUser, query: object = {}) =>
    (
      await app()
        .http()
        .get('/api/dashboard/me/history')
        .query(query)
        .set(user.auth)
        .expect(200)
    ).body.data;
  const wpms = (data: { items: { wpm: number }[] }) =>
    data.items.map(i => i.wpm);

  describe('GET /api/dashboard/me/history', () => {
    it('lists practice newest first, 25 at a time, with the total', async () => {
      const user = await createUser(app());
      await saveResults(app(), user, [40, 50, 60]);
      const data = await history(user);
      expect(data).toMatchObject({ total: 3, page: 0, limit: 25 });
      expect(wpms(data)).toEqual([60, 50, 40]);
      expect(data.items[0]).toEqual({
        id: expect.any(String),
        kind: 'free',
        wpm: 60,
        rawWpm: expect.any(Number),
        accuracy: expect.any(Number),
        consistency: expect.any(Number),
        mode: 'TIME',
        submode: 30,
        testLanguage: 'english',
        punctuation: false,
        numbers: false,
        duration: 30_000,
        flagged: false,
        createdAt: expect.any(String),
      });
    });

    it('pages', async () => {
      const user = await createUser(app());
      await saveResults(app(), user, [41, 42, 43, 44, 45]);
      expect(wpms(await history(user, { limit: 2, page: 1 }))).toEqual([
        43, 42,
      ]);
      expect((await history(user, { limit: 2, page: 1 })).total).toBe(5);
    });

    it.each([
      ['speed', 'wpm', 'desc', [70, 50, 40]],
      ['speed', 'wpm', 'asc', [40, 50, 70]],
      ['accuracy', 'accuracy', 'desc', [40, 70, 50]],
    ])('sorts by %s (%s %s)', async (_, sort, order, expected) => {
      const user = await createUser(app());
      await saveResult(app(), user, { wpm: 50, accuracy: 94 });
      await saveResult(app(), user, { wpm: 70, accuracy: 96 });
      await saveResult(app(), user, { wpm: 40, accuracy: 98 });
      expect(wpms(await history(user, { sort, order }))).toEqual(expected);
    });

    it('filters by language, kind, mode, length and date range', async () => {
      const user = await createUser(app());
      await saveResult(app(), user, { wpm: 40 });
      await saveResult(app(), user, { wpm: 50, testLanguage: 'german' });
      await saveResult(app(), user, { wpm: 60, kind: 'lesson' });
      await saveResult(app(), user, {
        wpm: 70,
        mode: 'WORDS',
        submode: 50,
        duration: 45_000,
      });
      const old = await saveResult(app(), user, { wpm: 30 });
      await app().prisma.result.update({
        where: { id: old.id },
        data: { createdAt: new Date('2025-01-15') },
      });
      expect(wpms(await history(user, { language: 'german' }))).toEqual([50]);
      expect(wpms(await history(user, { kind: 'lesson' }))).toEqual([60]);
      expect(
        wpms(await history(user, { kind: 'ranked', sort: 'wpm' })),
      ).toEqual([70, 50, 40, 30]);
      expect(wpms(await history(user, { mode: 'WORDS', submode: 50 }))).toEqual(
        [70],
      );
      expect(
        wpms(await history(user, { from: '2025-01-01', to: '2025-02-01' })),
      ).toEqual([30]);
    });

    it('includes flagged results, marked as such', async () => {
      const user = await createUser(app());
      await saveResult(app(), user, { wpm: 120, rhythm: 'robot' });
      expect((await history(user)).items[0]).toMatchObject({ flagged: true });
    });

    it.each([
      ['a limit over 100', { limit: 101 }],
      ['a negative page', { page: -1 }],
      ['an unknown sort', { sort: 'name' }],
      ['an unknown order', { order: 'up' }],
      ['a bad date', { from: 'last week' }],
      ['an unknown mode', { mode: 'ZEN' }],
    ])('rejects %s', async (_, query) => {
      const user = await createUser(app());
      await app()
        .http()
        .get('/api/dashboard/me/history')
        .query(query)
        .set(user.auth)
        .expect(400);
    });
  });

  describe('GET /api/dashboard/me/races', () => {
    it('lists your races, newest first, with how you placed', async () => {
      const me = await createUser(app());
      const other = await createUser(app());
      await storeFinishedRace(app(), me, [me, other], { name: 'First Race' });
      await storeFinishedRace(app(), other, [other, me], {
        name: 'Second Race',
      });
      const data = (
        await app()
          .http()
          .get('/api/dashboard/me/races')
          .set(me.auth)
          .expect(200)
      ).body.data;
      expect(data).toMatchObject({ total: 2, page: 0, limit: 25 });
      expect(
        data.items.map((i: { race: { name: string }; rank: number }) => [
          i.race.name,
          i.rank,
        ]),
      ).toEqual([
        ['Second Race', 2],
        ['First Race', 1],
      ]);
      expect(data.items[0].race).toMatchObject({
        subMode: 25,
        language: 'english',
        racers: 2,
      });
    });

    it('pages and rejects bad paging', async () => {
      const me = await createUser(app());
      for (let i = 0; i < 3; i++) await storeFinishedRace(app(), me, [me]);
      const page = (
        await app()
          .http()
          .get('/api/dashboard/me/races')
          .query({ limit: 2 })
          .set(me.auth)
      ).body.data;
      expect(page.items).toHaveLength(2);
      expect(page.total).toBe(3);
      await app()
        .http()
        .get('/api/dashboard/me/races')
        .query({ limit: 0 })
        .set(me.auth)
        .expect(400);
    });
  });
});
