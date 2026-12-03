import { afterEach, describe, expect, it, vi } from 'vitest';
import { setUpApp } from '../../support/app';
import { createUser } from '../../factories/user';
import { saveResult, saveResults } from '../../factories/result';
import { PUBLIC_CACHE_MS, TtlCache } from '../../../src/shared/cache/ttl-cache';
import { ResultService } from '../../../src/result/result.service';
import { StatsService } from '../../../src/stats/stats.service';

const TIME_30 = { mode: 'TIME', submode: 30, language: 'english' };

/**
 * Public boards and landing numbers are the same for everyone, so they're
 * computed once and reused for a while (PUBLIC_CACHE_MS). Other tests run
 * with the cache off; here it's on, and long enough not to expire mid-test.
 */
describe('Public answers are cached', () => {
  const app = setUpApp({
    override: b => b.overrideProvider(PUBLIC_CACHE_MS).useValue(60_000),
  });

  // The cache outlives the per-test database reset: start each test cold.
  const forget = () => {
    const services: object[] = [
      app().get(ResultService),
      app().get(StatsService),
    ];
    for (const service of services) {
      for (const field of Object.values(service)) {
        if (field instanceof TtlCache) field.clear();
      }
    }
  };
  afterEach(() => {
    vi.restoreAllMocks();
    forget();
  });

  const get = async (
    path: string,
    query: object = {},
    user?: { auth: object },
  ) => {
    const req = app().http().get(path).query(query);
    return (await (user ? req.set(user.auth as never) : req).expect(200)).body
      .data;
  };
  const board = () => get('/api/result/leaderboard', TIME_30);
  const summary = (user?: { auth: object }) =>
    get('/api/result/leaderboard/summary', TIME_30, user);

  describe('the leaderboard', () => {
    it('serves the same board until the cache expires', async () => {
      forget();
      const ann = await createUser(app(), { name: 'Ann' });
      await saveResult(app(), ann, { wpm: 60 });
      expect((await board()).map((e: { wpm: number }) => e.wpm)).toEqual([60]);

      const ben = await createUser(app(), { name: 'Ben' });
      await saveResult(app(), ben, { wpm: 90 });
      expect((await board()).map((e: { wpm: number }) => e.wpm)).toEqual([60]);

      forget(); // as when the TTL runs out
      expect((await board()).map((e: { wpm: number }) => e.wpm)).toEqual([
        90, 60,
      ]);
    });

    it('keeps each board and page size apart', async () => {
      forget();
      const ann = await createUser(app());
      await saveResult(app(), ann, { wpm: 60 });
      await saveResult(app(), ann, { wpm: 70, submode: 15 });

      expect((await board())[0].wpm).toBe(60);
      expect(
        (await get('/api/result/leaderboard', { ...TIME_30, submode: 15 }))[0]
          .wpm,
      ).toBe(70);
      expect(
        await get('/api/result/leaderboard', { ...TIME_30, limit: 1 }),
      ).toHaveLength(1);
    });

    it('runs one query for many visitors at once', async () => {
      forget();
      const ann = await createUser(app());
      await saveResult(app(), ann, { wpm: 60 });
      const queries = vi.spyOn(app().prisma, '$queryRaw');

      const boards = await Promise.all(
        Array.from({ length: 10 }, () => board()),
      );

      expect(boards.every(b => b.length === 1)).toBe(true);
      expect(queries).toHaveBeenCalledTimes(1);
    });
  });

  describe('the summary', () => {
    it('keeps your own best and rank fresh while the board is cached', async () => {
      forget();
      const [ann, ben] = [await createUser(app()), await createUser(app())];
      await saveResults(app(), ann, [80]);
      await saveResults(app(), ben, [60]);
      expect((await summary(ben)).me).toMatchObject({ rank: 2, wpm: 60 });

      // Ben improves: his own row is read fresh, others' come from the cache.
      await saveResult(app(), ben, { wpm: 95 });
      const now = await summary(ben);
      expect(now.me).toMatchObject({ rank: 1, wpm: 95 });
      // The board's numbers are still the cached ones.
      expect(now).toMatchObject({ typists: 2, median: 70, top: 80 });
    });

    it('counts a newcomer the cache has not seen yet', async () => {
      forget();
      const ann = await createUser(app());
      await saveResult(app(), ann, { wpm: 80 });
      expect((await summary()).typists).toBe(1);

      const newcomer = await createUser(app());
      await saveResult(app(), newcomer, { wpm: 50 });
      const seen = await summary(newcomer);
      // Never "rank 2 of 1".
      expect(seen.me.rank).toBe(2);
      expect(seen.typists).toBe(2);
    });
  });

  describe('GET /api/stats/public', () => {
    it('serves the same numbers for a while', async () => {
      forget();
      expect((await get('/api/stats/public')).testsCompleted).toBe(0);
      await saveResult(app(), await createUser(app()), { wpm: 60 });
      expect((await get('/api/stats/public')).testsCompleted).toBe(0);
      forget();
      expect((await get('/api/stats/public')).testsCompleted).toBe(1);
    });
  });
});
