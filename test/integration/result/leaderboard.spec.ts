import { describe, expect, it } from 'vitest';
import { setUpApp } from '../../support/app';
import { createUser } from '../../factories/user';
import { saveResult, saveResults } from '../../factories/result';
import { periodEnd, periodStart } from '../../../src/result/period';

const TIME_30 = { mode: 'TIME', submode: 30, language: 'english' };

describe('Leaderboard', () => {
  const app = setUpApp();
  const board = async (query: object = TIME_30) =>
    (await app().http().get('/api/result/leaderboard').query(query).expect(200))
      .body.data;
  const speeds = async (query?: object) =>
    (await board(query)).map((e: { wpm: number }) => e.wpm);

  describe('GET /api/result/leaderboard', () => {
    it('is public and ranks each typist once, by their best', async () => {
      const ann = await createUser(app(), { name: 'Ann' });
      const ben = await createUser(app(), { name: 'Ben' });
      await saveResults(app(), ann, [50, 70]);
      await saveResults(app(), ben, [60]);
      const rows = await board();
      expect(
        rows.map((r: { displayName: string; wpm: number; rank: number }) => [
          r.rank,
          r.displayName,
          r.wpm,
        ]),
      ).toEqual([
        [1, 'Ann', 70],
        [2, 'Ben', 60],
      ]);
    });

    it('shows each entry with its public details only', async () => {
      const ann = await createUser(app(), {
        name: 'Ann',
        email: 'ann@example.test',
      });
      await saveResult(app(), ann, { wpm: 70, consistency: 88 });
      const [row] = await board();
      expect(row).toEqual({
        rank: 1,
        userId: ann.id,
        username: ann.username,
        displayName: 'Ann',
        avatar: '',
        wpm: 70,
        rawWpm: expect.any(Number),
        accuracy: expect.any(Number),
        consistency: 88,
        xp: expect.any(Number),
        createdAt: expect.any(String),
      });
      expect(JSON.stringify(row)).not.toContain('ann@example.test');
    });

    it('breaks ties by accuracy, then by who got there first', async () => {
      const a = await createUser(app(), { name: 'Later' });
      const b = await createUser(app(), { name: 'Accurate' });
      const c = await createUser(app(), { name: 'Earlier' });
      await saveResult(app(), c, { wpm: 60, accuracy: 96 });
      await saveResult(app(), a, { wpm: 60, accuracy: 96 });
      await saveResult(app(), b, { wpm: 60, accuracy: 98 });
      expect(
        (await board()).map((r: { displayName: string }) => r.displayName),
      ).toEqual(['Accurate', 'Earlier', 'Later']);
    });

    it('filters by mode, length and language', async () => {
      const user = await createUser(app());
      await saveResult(app(), user, { wpm: 40 });
      await saveResult(app(), user, { wpm: 50, submode: 60 });
      await saveResult(app(), user, {
        wpm: 45,
        mode: 'WORDS',
        submode: 25,
        duration: 30_000,
      });
      await saveResult(app(), user, { wpm: 35, testLanguage: 'french' });
      expect(await speeds(TIME_30)).toEqual([40]);
      expect(await speeds({ ...TIME_30, submode: 60 })).toEqual([50]);
      expect(
        await speeds({ mode: 'WORDS', submode: 25, language: 'english' }),
      ).toEqual([45]);
      expect(await speeds({ ...TIME_30, language: 'french' })).toEqual([35]);
    });

    it('filters by punctuation and numbers when asked', async () => {
      const user = await createUser(app());
      const other = await createUser(app());
      await saveResult(app(), user, { wpm: 40, punctuation: true });
      await saveResult(app(), other, { wpm: 55, numbers: true });
      expect(await speeds({ ...TIME_30, punctuation: true })).toEqual([40]);
      expect(await speeds({ ...TIME_30, numbers: 'true' })).toEqual([55]);
      expect(await speeds({ ...TIME_30, punctuation: false })).toEqual([55]);
      expect(await speeds()).toEqual([55, 40]);
    });

    it('rejects a flag that is not true or false', async () => {
      await app()
        .http()
        .get('/api/result/leaderboard')
        .query({ ...TIME_30, punctuation: 'maybe' })
        .expect(400);
    });

    it('defaults to 30-second English tests', async () => {
      const user = await createUser(app());
      await saveResult(app(), user, { wpm: 44 });
      expect(await speeds({})).toEqual([44]);
    });

    it('leaves out unverified accounts and guests', async () => {
      const verified = await createUser(app());
      const unverified = await createUser(app(), { verified: false });
      const guest = await createUser(app(), { guest: true, verified: false });
      await saveResult(app(), verified, { wpm: 60 });
      await saveResult(app(), unverified, { wpm: 90 });
      await saveResult(app(), guest, { wpm: 99, shared: true });
      expect(await speeds()).toEqual([60]);
    });

    it('leaves out flagged results and practice that is not ranked', async () => {
      const user = await createUser(app());
      await saveResult(app(), user, { wpm: 50, kind: 'adaptive' });
      await saveResult(app(), user, { wpm: 120, rhythm: 'robot' });
      for (const kind of ['drill', 'lesson', 'text']) {
        await saveResult(app(), user, { wpm: 90, kind });
      }
      expect(await speeds()).toEqual([50]);
    });

    it('shows the top 50 by default and at most 100', async () => {
      const users = await Promise.all(
        Array.from({ length: 3 }, () => createUser(app())),
      );
      for (const [i, u] of users.entries())
        await saveResult(app(), u, { wpm: 40 + i });
      expect(await speeds({ ...TIME_30, limit: 2 })).toEqual([42, 41]);
      await app()
        .http()
        .get('/api/result/leaderboard')
        .query({ limit: 101 })
        .expect(400);
      await app()
        .http()
        .get('/api/result/leaderboard')
        .query({ limit: 0 })
        .expect(400);
    });

    it('rejects an unknown mode, language or length', async () => {
      for (const query of [
        { ...TIME_30, mode: 'ZEN' },
        { ...TIME_30, language: 'klingon' },
        { ...TIME_30, submode: 0 },
        { ...TIME_30, submode: 3601 },
      ]) {
        await app()
          .http()
          .get('/api/result/leaderboard')
          .query(query)
          .expect(400);
      }
    });

    it('is empty when nobody has typed the test', async () => {
      expect(await board()).toEqual([]);
    });

    describe('by period', () => {
      /** Moves a typist's results back in time (they were saved now). */
      const backdate = (userId: string, at: Date) =>
        app().prisma.result.updateMany({
          where: { userId },
          data: { createdAt: at },
        });
      const now = new Date();
      const monday = periodStart('week', now);
      const firstOfMonth = periodStart('month', now);

      it('this week counts only results since Monday (UTC)', async () => {
        const recent = await createUser(app(), { name: 'Recent' });
        const old = await createUser(app(), { name: 'Old' });
        await saveResult(app(), recent, { wpm: 60 });
        await saveResult(app(), old, { wpm: 90 });
        await backdate(old.id, new Date(monday.getTime() - 60_000));

        expect(await speeds({ ...TIME_30, period: 'week' })).toEqual([60]);
        expect(await speeds({ ...TIME_30, period: 'all' })).toEqual([90, 60]);
      });

      it('this month counts only results since the first (UTC)', async () => {
        const lastMonth = await createUser(app());
        await saveResult(app(), lastMonth, { wpm: 90 });
        await backdate(lastMonth.id, new Date(firstOfMonth.getTime() - 60_000));
        const thisMonth = await createUser(app());
        await saveResult(app(), thisMonth, { wpm: 50 });
        expect(await speeds({ ...TIME_30, period: 'month' })).toEqual([50]);
      });

      it('ranks your best within the period, and says when it starts over', async () => {
        const me = await createUser(app());
        await saveResult(app(), me, { wpm: 99 });
        await backdate(me.id, new Date(monday.getTime() - 60_000));
        await saveResult(app(), me, { wpm: 55 });

        const res = await app()
          .http()
          .get('/api/result/leaderboard/summary')
          .query({ ...TIME_30, period: 'week' })
          .set(me.auth)
          .expect(200);
        expect(res.body.data).toMatchObject({
          typists: 1,
          top: 55,
          me: { rank: 1, wpm: 55 },
          endsAt: periodEnd('week', now).toISOString(),
        });
      });

      it('rejects an unknown period', async () => {
        await app()
          .http()
          .get('/api/result/leaderboard')
          .query({ ...TIME_30, period: 'year' })
          .expect(400);
      });
    });
  });

  describe('GET /api/result/leaderboard/summary', () => {
    const summary = async (
      user?: { auth: object },
      query: object = TIME_30,
    ) => {
      const req = app()
        .http()
        .get('/api/result/leaderboard/summary')
        .query(query);
      return (await (user ? req.set(user.auth as never) : req).expect(200)).body
        .data;
    };

    it('counts typists and gives the median and top best', async () => {
      for (const wpm of [40, 50, 90])
        await saveResult(app(), await createUser(app()), { wpm });
      expect(await summary()).toEqual({
        typists: 3,
        median: 50,
        top: 90,
        me: null,
        endsAt: null,
      });
    });

    it('gives your own rank and best when signed in', async () => {
      const me = await createUser(app());
      for (const wpm of [80, 90])
        await saveResult(app(), await createUser(app()), { wpm });
      await saveResults(app(), me, [60, 70]);
      expect((await summary(me)).me).toMatchObject({ rank: 3, wpm: 70 });
    });

    it('shares a rank with others on the same speed', async () => {
      const me = await createUser(app());
      await saveResult(app(), await createUser(app()), { wpm: 70 });
      await saveResult(app(), me, { wpm: 70 });
      expect((await summary(me)).me.rank).toBe(1);
    });

    it('has no rank for you until you are on the board', async () => {
      const me = await createUser(app());
      await saveResult(app(), await createUser(app()), { wpm: 70 });
      expect((await summary(me)).me).toBeNull();
    });

    it('is empty for a board nobody is on', async () => {
      expect(await summary()).toEqual({
        typists: 0,
        median: null,
        top: null,
        me: null,
        endsAt: null,
      });
    });

    it('applies the same rules as the board (no unverified accounts)', async () => {
      await saveResult(app(), await createUser(app(), { verified: false }), {
        wpm: 99,
      });
      expect((await summary()).typists).toBe(0);
    });
  });
});
