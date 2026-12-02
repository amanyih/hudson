import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { setUpApp } from '../../support/app';
import { createUser, TestUser } from '../../factories/user';
import { makeFriends } from '../../factories/friend';
import { playDaily, todaysChallenge } from '../../factories/daily';
import { practiceResult } from '../../fixtures/practice-result';

const today = () => new Date().toISOString().slice(0, 10);

describe('Daily challenge', () => {
  const app = setUpApp();
  const view = async (user?: TestUser, language?: string) => {
    const req = app()
      .http()
      .get('/api/daily/today')
      .query(language ? { language } : {});
    return (await (user ? req.set(user.auth) : req).expect(200)).body.data;
  };
  const board = async (id: string, query: object = {}, user?: TestUser) => {
    const req = app().http().get(`/api/daily/${id}/board`).query(query);
    return (await (user ? req.set(user.auth) : req).expect(200)).body.data;
  };

  describe('GET /api/daily/today', () => {
    it("gives today's 30-word text, the same for everyone", async () => {
      const first = await view();
      expect(first).toMatchObject({
        date: today(),
        language: 'english',
        words: 30,
        entrants: 0,
        top: [],
        me: null,
      });
      expect(first.text.split(' ')).toHaveLength(30);
      expect(
        Date.parse(first.endsAt) - Date.parse(`${today()}T00:00:00Z`),
      ).toBe(24 * 60 * 60 * 1000);
      expect((await view()).text).toBe(first.text);
      expect(await app().prisma.dailyChallenge.count()).toBe(1);
    });

    it('has its own text per language, falling back to English for unknown ones', async () => {
      const english = await view();
      const spanish = await view(undefined, 'spanish');
      expect(spanish.language).toBe('spanish');
      expect(spanish.id).not.toBe(english.id);
      expect((await view(undefined, 'klingon')).id).toBe(english.id);
    });

    it('creates the day once even under concurrent first requests', async () => {
      const views = await Promise.all(Array.from({ length: 5 }, () => view()));
      expect(new Set(views.map(v => v.id)).size).toBe(1);
    });

    it('shows your attempts, rank, speed and streak when signed in', async () => {
      const user = await createUser(app());
      const daily = await todaysChallenge(app());
      await playDaily(app(), user, daily, { wpm: 66 });
      expect((await view(user)).me).toMatchObject({
        attempts: 1,
        rank: 1,
        wpm: 66,
        accuracy: expect.any(Number),
        streak: expect.objectContaining({ current: 1 }),
      });
    });

    it('has no personal section for guests', async () => {
      const guest = await createUser(app(), { guest: true, verified: false });
      expect((await view(guest)).me).toBeNull();
    });
  });

  describe('playing', () => {
    it("counts only each typist's first run", async () => {
      const user = await createUser(app());
      const daily = await todaysChallenge(app());
      await playDaily(app(), user, daily, { wpm: 50 });
      await playDaily(app(), user, daily, { wpm: 80 });
      const rows = await board(daily.id);
      expect(rows.map((r: { wpm: number }) => r.wpm)).toEqual([50]);
      expect((await view(user)).me.attempts).toBe(2);
    });

    it("must match the day's text: a words test of its length", async () => {
      const user = await createUser(app());
      const daily = await todaysChallenge(app());
      const res = await app()
        .http()
        .post('/api/result')
        .set(user.auth)
        .send(
          practiceResult({
            kind: 'daily',
            dailyId: daily.id,
            mode: 'TIME',
            submode: 30,
          }),
        )
        .expect(400);
      expect(res.body.message).toMatch(/doesn't match the daily text/);
    });

    it('needs a known daily id', async () => {
      const user = await createUser(app());
      const send = (dailyId?: string) =>
        app()
          .http()
          .post('/api/result')
          .set(user.auth)
          .send(
            practiceResult({
              kind: 'daily',
              dailyId,
              mode: 'WORDS',
              submode: 30,
            }),
          );
      expect((await send(undefined).expect(400)).body.message).toMatch(
        /needs dailyId/,
      );
      expect((await send(randomUUID()).expect(400)).body.message).toMatch(
        /Unknown daily/,
      );
    });

    it('closes ten minutes after the day ends', async () => {
      const user = await createUser(app());
      const old = await app().prisma.dailyChallenge.create({
        data: {
          date: '2020-01-01',
          language: 'english',
          text: Array(30).fill('word').join(' '),
        },
      });
      const res = await app()
        .http()
        .post('/api/result')
        .set(user.auth)
        .send(
          practiceResult({
            kind: 'daily',
            dailyId: old.id,
            mode: 'WORDS',
            submode: 30,
            duration: 30_000,
          }),
        )
        .expect(400);
      expect(res.body.message).toMatch(/has ended/);
    });

    it('drops a daily id sent on an ordinary test', async () => {
      const user = await createUser(app());
      const daily = await todaysChallenge(app());
      const saved = (
        await app()
          .http()
          .post('/api/result')
          .set(user.auth)
          .send(practiceResult({ kind: 'free', dailyId: daily.id }))
          .expect(201)
      ).body.data;
      expect(saved.dailyId).toBeNull();
    });

    it('never counts toward personal bests', async () => {
      const user = await createUser(app());
      await playDaily(app(), user, await todaysChallenge(app()), { wpm: 90 });
      expect(
        (await app().http().get('/api/result/me/bests').set(user.auth)).body
          .data,
      ).toEqual([]);
    });
  });

  describe('GET /api/daily/:id/board', () => {
    it('ranks first runs by speed, then accuracy, then time', async () => {
      const daily = await todaysChallenge(app());
      const names = ['Slow', 'Fast', 'Accurate'];
      const [slow, fast, accurate] = await Promise.all(
        names.map(name => createUser(app(), { name })),
      );
      await playDaily(app(), slow, daily, { wpm: 40 });
      await playDaily(app(), fast, daily, { wpm: 70, accuracy: 96 });
      await playDaily(app(), accurate, daily, { wpm: 70, accuracy: 98 });
      const rows = await board(daily.id);
      expect(
        rows.map((r: { rank: number; displayName: string }) => [
          r.rank,
          r.displayName,
        ]),
      ).toEqual([
        [1, 'Accurate'],
        [2, 'Fast'],
        [3, 'Slow'],
      ]);
      expect(rows[0]).toMatchObject({
        userId: accurate.id,
        username: accurate.username,
        avatar: '',
        xp: expect.any(Number),
      });
    });

    it('leaves out unverified accounts, guests and flagged runs', async () => {
      const daily = await todaysChallenge(app());
      await playDaily(
        app(),
        await createUser(app(), { verified: false }),
        daily,
        { wpm: 90 },
      );
      await playDaily(
        app(),
        await createUser(app(), { guest: true, verified: false }),
        daily,
        { wpm: 95, shared: true },
      );
      await playDaily(app(), await createUser(app()), daily, {
        wpm: 120,
        rhythm: 'robot',
      });
      expect(await board(daily.id)).toEqual([]);
    });

    it('shows just you and your friends with scope=friends', async () => {
      const me = await createUser(app(), { name: 'Me' });
      const friend = await createUser(app(), { name: 'Friend' });
      const stranger = await createUser(app(), { name: 'Stranger' });
      await makeFriends(app(), me, friend);
      const daily = await todaysChallenge(app());
      for (const u of [me, friend, stranger]) await playDaily(app(), u, daily);
      const rows = await board(daily.id, { scope: 'friends' }, me);
      expect(
        rows.map((r: { displayName: string }) => r.displayName).sort(),
      ).toEqual(['Friend', 'Me']);
      expect(await board(daily.id, { scope: 'friends' })).toHaveLength(3);
    });

    it('limits the rows', async () => {
      const daily = await todaysChallenge(app());
      for (let i = 0; i < 3; i++)
        await playDaily(app(), await createUser(app()), daily);
      expect(await board(daily.id, { limit: 2 })).toHaveLength(2);
    });

    it('rejects a bad limit or scope, and answers 404 for an unknown day', async () => {
      const daily = await todaysChallenge(app());
      for (const query of [
        { limit: 'all' },
        { limit: 0 },
        { scope: 'world' },
      ]) {
        await app()
          .http()
          .get(`/api/daily/${daily.id}/board`)
          .query(query)
          .expect(400);
      }
      await app().http().get(`/api/daily/${randomUUID()}/board`).expect(404);
    });
  });

  describe('GET /api/daily/day', () => {
    it("describes a day's challenge", async () => {
      const daily = await todaysChallenge(app());
      await playDaily(app(), await createUser(app()), daily);
      const day = (
        await app()
          .http()
          .get('/api/daily/day')
          .query({ date: today() })
          .expect(200)
      ).body.data;
      expect(day).toEqual({
        id: daily.id,
        date: today(),
        language: 'english',
        words: 30,
        entrants: 1,
      });
    });

    it('answers 404 for a day without a challenge', async () => {
      await app()
        .http()
        .get('/api/daily/day')
        .query({ date: '2020-02-02' })
        .expect(404);
    });
  });

  describe('streaks', () => {
    const streak = async (user: TestUser) =>
      (
        await app()
          .http()
          .get('/api/daily/streak/me')
          .set(user.auth)
          .expect(200)
      ).body.data;
    const daysAgo = (n: number) =>
      new Date(Date.now() - n * 864e5).toISOString().slice(0, 10);

    it('counts consecutive days played', async () => {
      const user = await createUser(app());
      await app().prisma.dailyPlay.createMany({
        data: [2, 1].map(n => ({ userId: user.id, date: daysAgo(n) })),
      });
      await playDaily(app(), user, await todaysChallenge(app()));
      expect(await streak(user)).toMatchObject({ current: 3 });
    });

    it("merges the days played on this device into the account's streak", async () => {
      const user = await createUser(app());
      const merged = (
        await app()
          .http()
          .post('/api/daily/streak/merge')
          .set(user.auth)
          .send({ dates: [daysAgo(1), daysAgo(0), daysAgo(0)] })
          .expect(201)
      ).body.data;
      expect(merged).toMatchObject({ current: 2 });
      expect(
        await app().prisma.dailyPlay.count({ where: { userId: user.id } }),
      ).toBe(2);
    });

    it('ignores future, very old and malformed dates when merging', async () => {
      const user = await createUser(app());
      const future = new Date(Date.now() + 2 * 864e5)
        .toISOString()
        .slice(0, 10);
      await app()
        .http()
        .post('/api/daily/streak/merge')
        .set(user.auth)
        .send({ dates: [future, '2001-01-01', 'yesterday', '2024-13-45'] })
        .expect(201);
      expect(
        await app().prisma.dailyPlay.count({ where: { userId: user.id } }),
      ).toBe(0);
    });

    it('rejects more than 400 dates or a non-list', async () => {
      const user = await createUser(app());
      await app()
        .http()
        .post('/api/daily/streak/merge')
        .set(user.auth)
        .send({ dates: Array(401).fill(today()) })
        .expect(400);
      await app()
        .http()
        .post('/api/daily/streak/merge')
        .set(user.auth)
        .send({ dates: today() })
        .expect(400);
    });

    it('requires signing in', async () => {
      await app().http().get('/api/daily/streak/me').expect(401);
      await app()
        .http()
        .post('/api/daily/streak/merge')
        .send({ dates: [] })
        .expect(401);
    });
  });
});
