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

  describe('recent typing counts most', () => {
    const DAY = 86_400_000;
    /** Pretends the user's key rows were last written `days` ago. */
    const age = (user: TestUser, days: number) =>
      app().prisma.$executeRaw`
        UPDATE "UserKeyStat" SET "updatedAt" = NOW() - make_interval(days => ${days}::int)
        WHERE "userId" = ${user.id}`;

    it('a test from two weeks ago counts half as much as one today', async () => {
      const user = await createUser(app());
      // Then: half missed, slow. Now: clean and quick.
      await saveResult(app(), user, { keyStats: { a: [10, 5, 4000, 10] } });
      await age(user, 14);
      await saveResult(app(), user, { keyStats: { a: [10, 0, 1000, 10] } });
      const [a] = await get(user, 'keys');
      expect(a).toMatchObject({
        // Lifetime counts stay exact…
        attempts: 20,
        misses: 5,
        latencySum: 5000,
        latencyCount: 20,
        // …rates weigh the old test half: 2.5 / 15 and 3000 / 15.
        errorRate: 0.167,
        avgLatency: 200,
      });
    });

    it('a key you have since fixed stops ranking as your weakest', async () => {
      const user = await createUser(app());
      await saveResult(app(), user, {
        keyStats: { q: [40, 20, 12000, 40], e: [40, 2, 8000, 40] },
      });
      await age(user, 90);
      await saveResult(app(), user, {
        keyStats: { q: [40, 0, 8000, 40], e: [40, 8, 12000, 40] },
      });
      const { keys } = await get(user, 'weakness');
      expect(keys.map((k: { key: string }) => k.key)).toEqual(['e', 'q']);
      // Confidence still comes from everything typed.
      expect(keys[0]).toMatchObject({ attempts: 80, confidence: 0.8 });
    });

    it('a long break keeps your weak keys (rates, not confidence, fade)', async () => {
      const user = await createUser(app());
      await saveResult(app(), user, {
        keyStats: { q: [40, 20, 12000, 40], e: [40, 2, 8000, 40] },
      });
      const before = await get(user, 'weakness');
      await age(user, 365);
      expect(await get(user, 'weakness')).toEqual(before);
    });

    it('deleting an old test takes out only what it still counts for', async () => {
      const user = await createUser(app());
      const old = await saveResult(app(), user, {
        keyStats: { a: [10, 10, 2000, 10] },
      });
      await app().prisma.result.update({
        where: { id: old.id },
        data: { createdAt: new Date(Date.now() - 14 * DAY) },
      });
      await age(user, 14);
      await saveResult(app(), user, { keyStats: { a: [10, 0, 2000, 10] } });
      expect((await get(user, 'keys'))[0].errorRate).toBe(0.333);
      await app()
        .http()
        .delete(`/api/result/${old.id}`)
        .set(user.auth)
        .expect(200);
      expect((await get(user, 'keys'))[0]).toMatchObject({
        attempts: 10,
        misses: 0,
        errorRate: 0,
        avgLatency: 200,
      });
    });

    it('letter pairs fade the same way', async () => {
      const user = await createUser(app());
      await saveResult(app(), user, { bigramStats: { th: [10, 5, 4000, 10] } });
      await app().prisma.$executeRaw`
        UPDATE "UserBigramStat" SET "updatedAt" = NOW() - make_interval(days => 14)
        WHERE "userId" = ${user.id}`;
      await saveResult(app(), user, { bigramStats: { th: [10, 0, 1000, 10] } });
      expect((await get(user, 'bigrams'))[0]).toMatchObject({
        attempts: 20,
        errorRate: 0.167,
        avgLatency: 200,
      });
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
