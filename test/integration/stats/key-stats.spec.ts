import { describe, expect, it } from 'vitest';
import { setUpApp } from '../../support/app';
import { createUser, TestUser } from '../../factories/user';
import { saveResult } from '../../factories/result';

/** Per-key and letter-pair totals: what adaptive practice learns from. */
describe('Key and letter-pair stats', () => {
  const app = setUpApp();
  const get = async (user: TestUser, path: string, query: object = {}) =>
    (
      await app()
        .http()
        .get(`/api/stats/me/${path}`)
        .query(query)
        .set(user.auth)
        .expect(200)
    ).body.data;

  describe('GET /api/stats/me/keys', () => {
    it('adds up every test, most practised key first, with error rate and speed', async () => {
      const user = await createUser(app());
      await saveResult(app(), user, {
        keyStats: { a: [10, 1, 1500, 9], b: [4, 2, 900, 2] },
      });
      await saveResult(app(), user, { keyStats: { a: [10, 1, 1500, 9] } });
      expect(await get(user, 'keys')).toEqual([
        {
          key: 'a',
          attempts: 20,
          misses: 2,
          latencySum: 3000,
          latencyCount: 18,
          errorRate: 0.1,
          avgLatency: 167,
        },
        {
          key: 'b',
          attempts: 4,
          misses: 2,
          latencySum: 900,
          latencyCount: 2,
          errorRate: 0.5,
          avgLatency: 450,
        },
      ]);
    });

    it('keeps languages apart (English by default)', async () => {
      const user = await createUser(app());
      await saveResult(app(), user, { keyStats: { a: [5, 0, 500, 5] } });
      await saveResult(app(), user, {
        testLanguage: 'spanish',
        keyStats: { ñ: [3, 1, 600, 2] },
      });
      expect(
        (await get(user, 'keys')).map((k: { key: string }) => k.key),
      ).toEqual(['a']);
      expect(
        (await get(user, 'keys', { language: 'spanish' })).map(
          (k: { key: string }) => k.key,
        ),
      ).toEqual(['ñ']);
    });

    it('has no speed for a key never timed', async () => {
      const user = await createUser(app());
      await saveResult(app(), user, { keyStats: { z: [2, 2, 0, 0] } });
      expect((await get(user, 'keys'))[0]).toMatchObject({
        errorRate: 1,
        avgLatency: null,
      });
    });

    it('only shows your own', async () => {
      const me = await createUser(app());
      await saveResult(app(), await createUser(app()), {
        keyStats: { a: [5, 0, 500, 5] },
      });
      expect(await get(me, 'keys')).toEqual([]);
    });

    it('rejects an unknown language', async () => {
      const user = await createUser(app());
      await app()
        .http()
        .get('/api/stats/me/keys')
        .query({ language: 'klingon' })
        .set(user.auth)
        .expect(400);
    });
  });

  describe('GET /api/stats/me/bigrams', () => {
    it('lists letter pairs, most practised first, up to the limit', async () => {
      const user = await createUser(app());
      await saveResult(app(), user, {
        bigramStats: {
          th: [9, 0, 900, 9],
          he: [6, 1, 700, 5],
          in: [3, 0, 300, 3],
        },
      });
      expect(
        (await get(user, 'bigrams')).map((b: { key: string }) => b.key),
      ).toEqual(['th', 'he', 'in']);
      expect(
        (await get(user, 'bigrams', { limit: 2 })).map(
          (b: { key: string }) => b.key,
        ),
      ).toEqual(['th', 'he']);
    });

    it('rejects a limit outside 1-500', async () => {
      const user = await createUser(app());
      for (const limit of [0, 501]) {
        await app()
          .http()
          .get('/api/stats/me/bigrams')
          .query({ limit })
          .set(user.auth)
          .expect(400);
      }
    });
  });

  describe('GET /api/stats/me/weakness', () => {
    it('ranks the weakest keys first', async () => {
      const user = await createUser(app());
      await saveResult(app(), user, {
        keyStats: {
          a: [100, 2, 15000, 98],
          s: [100, 3, 16000, 97],
          q: [100, 30, 40000, 70],
        },
      });
      const weakness = await get(user, 'weakness');
      expect(weakness.language).toBe('english');
      expect(weakness.keystrokes).toBe(300);
      expect(weakness.keys[0]).toMatchObject({ key: 'q', errorRate: 0.3 });
      expect(weakness.keys.map((k: { score: number }) => k.score)).toEqual(
        [...weakness.keys.map((k: { score: number }) => k.score)].sort(
          (a, b) => b - a,
        ),
      );
    });

    it('trusts a rarely seen key less', async () => {
      const user = await createUser(app());
      await saveResult(app(), user, {
        keyStats: { a: [200, 0, 20000, 200], x: [2, 1, 400, 1] },
      });
      const x = (await get(user, 'weakness')).keys.find(
        (k: { key: string }) => k.key === 'x',
      );
      expect(x.confidence).toBeCloseTo(2 / 22, 3);
    });

    it('only ranks letter pairs seen at least three times', async () => {
      const user = await createUser(app());
      await saveResult(app(), user, {
        bigramStats: { th: [3, 1, 300, 2], qz: [2, 2, 0, 0] },
      });
      const pairs = (await get(user, 'weakness')).bigrams.map(
        (b: { key: string }) => b.key,
      );
      expect(pairs).toEqual(['th']);
    });

    it('is empty for someone with no history', async () => {
      const user = await createUser(app());
      expect(await get(user, 'weakness')).toEqual({
        language: 'english',
        keystrokes: 0,
        keys: [],
        bigrams: [],
      });
    });
  });

  describe('POST /api/stats/me/merge', () => {
    const merge = (user: TestUser, body: object) =>
      app().http().post('/api/stats/me/merge').set(user.auth).send(body);

    it("adds a guest's local stats to the account and returns the new weakness", async () => {
      const user = await createUser(app());
      await saveResult(app(), user, { keyStats: { a: [10, 1, 1000, 9] } });
      const res = await merge(user, {
        language: 'english',
        keyStats: { a: [5, 0, 500, 5] },
        bigramStats: { ab: [3, 0, 300, 3] },
      }).expect(201);
      expect(res.body.data.keystrokes).toBe(15);
      expect((await get(user, 'keys'))[0]).toMatchObject({
        key: 'a',
        attempts: 15,
        misses: 1,
      });
      expect((await get(user, 'bigrams'))[0]).toMatchObject({
        key: 'ab',
        attempts: 3,
      });
    });

    it.each([
      ['an unknown language', { language: 'klingon', keyStats: {} }],
      ['no language', { keyStats: { a: [1, 0, 1, 1] } }],
      [
        'misses above attempts',
        { language: 'english', keyStats: { a: [1, 5, 1, 1] } },
      ],
      [
        'a two-letter key',
        { language: 'english', keyStats: { ab: [1, 0, 1, 1] } },
      ],
    ])('rejects %s', async (_, body) => {
      const user = await createUser(app());
      await merge(user, body).expect(400);
    });

    it('requires signing in', async () => {
      await app()
        .http()
        .post('/api/stats/me/merge')
        .send({ language: 'english' })
        .expect(401);
    });
  });
});
