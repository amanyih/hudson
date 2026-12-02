import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { setUpApp } from '../../support/app';
import { createUser, earnedBadges } from '../../factories/user';
import { saveResult, saveResults } from '../../factories/result';

describe('Reading and deleting your results', () => {
  const app = setUpApp();

  describe('GET /api/result/me', () => {
    it('lists your results, newest first', async () => {
      const user = await createUser(app());
      await saveResults(app(), user, [40, 50, 60]);
      const list = (
        await app().http().get('/api/result/me').set(user.auth).expect(200)
      ).body.data;
      expect(list.map((r: { wpm: number }) => r.wpm)).toEqual([60, 50, 40]);
    });

    it('pages through them (10 by default)', async () => {
      const user = await createUser(app());
      await saveResults(
        app(),
        user,
        [31, 32, 33, 34, 35, 36, 37, 38, 39, 40, 41, 42],
      );
      const get = async (query: object) =>
        (
          await app()
            .http()
            .get('/api/result/me')
            .query(query)
            .set(user.auth)
            .expect(200)
        ).body.data.map((r: { wpm: number }) => r.wpm);
      expect(await get({})).toHaveLength(10);
      expect(await get({ page: 1, limit: 5 })).toEqual([37, 36, 35, 34, 33]);
      expect(await get({ page: 2, limit: 5 })).toEqual([32, 31]);
    });

    it('only lists your own results', async () => {
      const me = await createUser(app());
      const other = await createUser(app());
      await saveResult(app(), other, { wpm: 99 });
      expect(
        (await app().http().get('/api/result/me').set(me.auth)).body.data,
      ).toEqual([]);
    });

    it('rejects a page size over 100 or a negative page', async () => {
      const user = await createUser(app());
      await app()
        .http()
        .get('/api/result/me')
        .query({ limit: 101 })
        .set(user.auth)
        .expect(400);
      await app()
        .http()
        .get('/api/result/me')
        .query({ page: -1 })
        .set(user.auth)
        .expect(400);
    });
  });

  describe('GET /api/result/:id', () => {
    it('returns one of your results', async () => {
      const user = await createUser(app());
      const saved = await saveResult(app(), user, { wpm: 55 });
      const res = await app()
        .http()
        .get(`/api/result/${saved.id}`)
        .set(user.auth)
        .expect(200);
      expect(res.body.data).toMatchObject({ id: saved.id, wpm: 55 });
    });

    it("hides someone else's result as not found", async () => {
      const owner = await createUser(app());
      const other = await createUser(app());
      const saved = await saveResult(app(), owner);
      await app()
        .http()
        .get(`/api/result/${saved.id}`)
        .set(other.auth)
        .expect(404);
    });

    it('answers 404 for an unknown id and 400 for an id that is not a UUID', async () => {
      const user = await createUser(app());
      await app()
        .http()
        .get(`/api/result/${randomUUID()}`)
        .set(user.auth)
        .expect(404);
      await app().http().get('/api/result/123').set(user.auth).expect(400);
    });
  });

  describe('DELETE /api/result/:id', () => {
    it('deletes the result and recomputes your numbers', async () => {
      const user = await createUser(app());
      const [, fast] = await saveResults(app(), user, [50, 80]);
      await app()
        .http()
        .delete(`/api/result/${fast.id}`)
        .set(user.auth)
        .expect(200);
      const data = await app().prisma.userData.findUniqueOrThrow({
        where: { userId: user.id },
      });
      expect(data).toMatchObject({ completedTests: 1, personalBest: 50 });
    });

    it('takes its key stats back out', async () => {
      const user = await createUser(app());
      const keyStats = { a: [10, 2, 1200, 8] };
      await saveResult(app(), user, { keyStats });
      const second = await saveResult(app(), user, { keyStats });
      await app()
        .http()
        .delete(`/api/result/${second.id}`)
        .set(user.auth)
        .expect(200);
      const stat = await app().prisma.userKeyStat.findFirstOrThrow({
        where: { userId: user.id },
      });
      expect(stat).toMatchObject({ attempts: 10, misses: 2 });
    });

    it('keeps badges already earned', async () => {
      const user = await createUser(app());
      const saved = await saveResult(app(), user, { wpm: 45 });
      await app()
        .http()
        .delete(`/api/result/${saved.id}`)
        .set(user.auth)
        .expect(200);
      expect(await earnedBadges(app(), user)).toContain('practice_40_wpm');
    });

    it("cannot delete someone else's result", async () => {
      const owner = await createUser(app());
      const other = await createUser(app());
      const saved = await saveResult(app(), owner);
      await app()
        .http()
        .delete(`/api/result/${saved.id}`)
        .set(other.auth)
        .expect(404);
      expect(await app().prisma.result.count()).toBe(1);
    });

    it('returns 404 the second time', async () => {
      const user = await createUser(app());
      const saved = await saveResult(app(), user);
      await app()
        .http()
        .delete(`/api/result/${saved.id}`)
        .set(user.auth)
        .expect(200);
      await app()
        .http()
        .delete(`/api/result/${saved.id}`)
        .set(user.auth)
        .expect(404);
    });
  });
});
