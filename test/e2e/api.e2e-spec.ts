import { io } from 'socket.io-client';
import { bearer, createTestContext, TestContext } from './helpers';

const practiceResult = (overrides: Record<string, unknown> = {}) => ({
  wpm: 60,
  rawWpm: 64,
  accuracy: 96,
  charactersTotal: 150,
  mode: 'TIME',
  submode: 30,
  punctuation: false,
  numbers: false,
  testLanguage: 'english',
  keySpacing: [120, 130],
  keyDuration: [],
  duration: 30_000,
  ...overrides,
});

describe('Hudson API (e2e)', () => {
  let ctx: TestContext;

  beforeAll(async () => {
    ctx = await createTestContext();
  });
  beforeEach(() => ctx.reset());
  afterAll(() => ctx.close());

  describe('authentication', () => {
    it('rejects missing, malformed, expired and foreign tokens with 401', async () => {
      await ctx.http().get('/api/user/me').expect(401);
      await ctx.http().get('/api/user/me').set(bearer('nope')).expect(401);
      const expired = await ctx.sign({ sub: 'x' }, { expired: true });
      await ctx.http().get('/api/user/me').set(bearer(expired)).expect(401);
      const foreign = await ctx.sign(
        { sub: 'x' },
        { issuer: 'https://evil.test' },
      );
      await ctx.http().get('/api/user/me').set(bearer(foreign)).expect(401);
    });

    it('provisions a user once, even for concurrent first requests', async () => {
      const user = await ctx.user({ name: 'Ada' });
      const responses = await Promise.all(
        Array.from({ length: 4 }, () =>
          ctx.http().get('/api/user/me').set(bearer(user.token)),
        ),
      );
      expect(responses.map(r => r.status)).toEqual([200, 200, 200, 200]);
      expect(await ctx.prisma.user.count()).toBe(1);
      const me = responses[0].body.data;
      expect(me).toMatchObject({ email: user.email, verified: true });
      expect(me.UserData.displayName).toBe('Ada');
      expect(me).not.toHaveProperty('passwordHash');
      expect(me).not.toHaveProperty('betterAuthSubject');
    });

    it('does not adopt an existing account through an unverified email', async () => {
      await ctx.prisma.user.create({ data: { email: 'taken@example.test' } });
      const attacker = await ctx.user({
        email: 'taken@example.test',
        emailVerified: false,
      });
      // The unique email blocks a second account; the legacy one stays unlinked.
      await ctx
        .http()
        .get('/api/user/me')
        .set(bearer(attacker.token))
        .expect(409);
      const legacy = await ctx.prisma.user.findUnique({
        where: { email: 'taken@example.test' },
      });
      expect(legacy.betterAuthSubject).toBeNull();
    });

    it('removed legacy endpoints are gone', async () => {
      const user = await ctx.user();
      await ctx.http().post('/api/auth/login').send({}).expect(404);
      await ctx.http().get('/api/user').set(bearer(user.token)).expect(404);
      await ctx
        .http()
        .post('/api/user')
        .set(bearer(user.token))
        .send({})
        .expect(404);
      await ctx.http().get('/api/result').set(bearer(user.token)).expect(404);
    });
  });

  describe('practice results', () => {
    it('saves results, updates stats, awards badges with XP and notifies', async () => {
      const user = await ctx.user();
      const created = await ctx
        .http()
        .post('/api/result')
        .set(bearer(user.token))
        .send(practiceResult())
        .expect(201);
      expect(created.body.data.newBadges.map(b => b.key).sort()).toEqual([
        'practice_50_wpm',
        'practice_95_accuracy',
      ]);

      const me = (await ctx.http().get('/api/user/me').set(bearer(user.token)))
        .body.data;
      expect(me.UserData).toMatchObject({
        personalBest: 60,
        completedTests: 1,
        timeSpent: 30_000,
        xp: 10 + 100 + 100,
      });
      expect(me.UserAchievement).toHaveLength(2);

      const unread = await ctx
        .http()
        .get('/api/notification/unread-count')
        .set(bearer(user.token));
      expect(unread.body.data.count).toBe(2);
    });

    it('is idempotent per attempt id', async () => {
      const user = await ctx.user();
      const body = practiceResult({
        attemptId: '6f1c2b0e-3a43-4a7a-9f3e-1d2c3b4a5e6f',
      });
      await ctx
        .http()
        .post('/api/result')
        .set(bearer(user.token))
        .send(body)
        .expect(201);
      await ctx
        .http()
        .post('/api/result')
        .set(bearer(user.token))
        .send(body)
        .expect(201);
      expect(await ctx.prisma.result.count()).toBe(1);
    });

    it('rejects invalid and implausible results', async () => {
      const user = await ctx.user();
      for (const bad of [
        { wpm: 900 },
        { accuracy: 101 },
        { submode: 7 },
        { testLanguage: 'klingon' },
        { duration: 0 },
        { userId: 'someone-else' },
      ]) {
        await ctx
          .http()
          .post('/api/result')
          .set(bearer(user.token))
          .send(practiceResult(bad))
          .expect(400);
      }
    });

    it('only lets owners read or delete results, and recomputes stats', async () => {
      const owner = await ctx.user();
      const other = await ctx.user();
      const { id } = (
        await ctx
          .http()
          .post('/api/result')
          .set(bearer(owner.token))
          .send(practiceResult())
      ).body.data;

      await ctx
        .http()
        .get(`/api/result/${id}`)
        .set(bearer(other.token))
        .expect(404);
      await ctx
        .http()
        .delete(`/api/result/${id}`)
        .set(bearer(other.token))
        .expect(404);
      await ctx
        .http()
        .delete(`/api/result/${id}`)
        .set(bearer(owner.token))
        .expect(200);

      const me = (await ctx.http().get('/api/user/me').set(bearer(owner.token)))
        .body.data;
      expect(me.UserData).toMatchObject({ completedTests: 0, personalBest: 0 });
    });

    it('ranks each user once by their best result on a public leaderboard', async () => {
      const a = await ctx.user({ name: 'Alpha' });
      const b = await ctx.user({ name: 'Bravo' });
      for (const [user, wpm] of [
        [a, 50],
        [a, 80],
        [b, 70],
      ] as const) {
        await ctx
          .http()
          .post('/api/result')
          .set(bearer(user.token))
          .send(practiceResult({ wpm, rawWpm: wpm }))
          .expect(201);
      }
      await ctx
        .http()
        .post('/api/result')
        .set(bearer(b.token))
        .send(practiceResult({ wpm: 150, rawWpm: 150, submode: 60 }))
        .expect(201);

      const board = (
        await ctx
          .http()
          .get('/api/result/leaderboard?mode=TIME&submode=30&language=english')
      ).body.data;
      expect(board.map(e => [e.rank, e.displayName, e.wpm])).toEqual([
        [1, 'Alpha', 80],
        [2, 'Bravo', 70],
      ]);

      await ctx.http().get('/api/result/leaderboard?submode=abc').expect(400);
      await ctx.http().get('/api/result/leaderboard?limit=1000').expect(400);
    });
  });

  describe('profile and settings', () => {
    it('partial updates keep the other fields', async () => {
      const user = await ctx.user();
      await ctx
        .http()
        .patch('/api/user-data/me')
        .set(bearer(user.token))
        .send({ displayName: 'Lightning', bio: 'Ka-chow' })
        .expect(200);
      const res = await ctx
        .http()
        .patch('/api/user-data/me')
        .set(bearer(user.token))
        .send({ bio: 'Speed. I am speed.' })
        .expect(200);
      expect(res.body.data).toMatchObject({
        displayName: 'Lightning',
        bio: 'Speed. I am speed.',
      });

      await ctx
        .http()
        .patch('/api/user-data/me')
        .set(bearer(user.token))
        .send({ xp: 99999 })
        .expect(400);
      await ctx
        .http()
        .patch('/api/user-data/me')
        .set(bearer(user.token))
        .send({ avatar: 'javascript:alert(1)' })
        .expect(400);

      await ctx
        .http()
        .patch('/api/configuration/me')
        .set(bearer(user.token))
        .send({ mode: 'WORDS', words: 50 })
        .expect(200);
      const config = await ctx
        .http()
        .patch('/api/configuration/me')
        .set(bearer(user.token))
        .send({ theme: 'DARK' })
        .expect(200);
      expect(config.body.data).toMatchObject({
        mode: 'WORDS',
        words: 50,
        theme: 'DARK',
        time: 30,
      });
      await ctx
        .http()
        .patch('/api/configuration/me')
        .set(bearer(user.token))
        .send({ time: 25 })
        .expect(400);
    });

    it('serves public profiles and badges without login, and searches users', async () => {
      const user = await ctx.user({ name: 'Sally Carrera' });
      const finder = await ctx.user({ name: 'Mater' });
      const me = (await ctx.http().get('/api/user/me').set(bearer(user.token)))
        .body.data;
      await ctx.http().get('/api/user/me').set(bearer(finder.token));

      const profile = (await ctx.http().get(`/api/user/${me.id}`).expect(200))
        .body.data;
      expect(profile.UserData.displayName).toBe('Sally Carrera');
      expect(profile).not.toHaveProperty('email');

      const badges = (await ctx.http().get('/api/badge').expect(200)).body.data;
      expect(badges.length).toBeGreaterThanOrEqual(5);

      const found = (
        await ctx
          .http()
          .get('/api/user/search?q=sally')
          .set(bearer(finder.token))
          .expect(200)
      ).body.data;
      expect(found).toEqual([
        { id: me.id, displayName: 'Sally Carrera', avatar: '' },
      ]);
      const self = (
        await ctx
          .http()
          .get('/api/user/search?q=mater')
          .set(bearer(finder.token))
      ).body.data;
      expect(self).toEqual([]);
    });

    it('deleting your account also removes races you host', async () => {
      const host = await ctx.user();
      await ctx
        .http()
        .post('/api/race')
        .set(bearer(host.token))
        .send({ name: 'Doomed', subMode: 25, language: 'english' })
        .expect(201);
      await ctx
        .http()
        .delete('/api/user/me')
        .set(bearer(host.token))
        .expect(200);
      expect(await ctx.prisma.race.count()).toBe(0);
    });
  });

  describe('stats, bests and live notifications', () => {
    it('serves public site stats with a podium', async () => {
      const fast = await ctx.user({ name: 'Fast' });
      const slow = await ctx.user({ name: 'Slow' });
      for (const [user, wpm] of [
        [fast, 120],
        [fast, 90],
        [slow, 40],
      ] as const) {
        await ctx
          .http()
          .post('/api/result')
          .set(bearer(user.token))
          .send(practiceResult({ wpm, rawWpm: wpm }))
          .expect(201);
      }
      const stats = (await ctx.http().get('/api/stats/public').expect(200)).body
        .data;
      expect(stats).toMatchObject({
        racers: 2,
        testsCompleted: 3,
        topWpm: 120,
      });
      expect(stats.podium.map(p => [p.displayName, p.wpm])).toEqual([
        ['Fast', 120],
        ['Slow', 40],
      ]);
    });

    it('returns personal bests per test configuration', async () => {
      const user = await ctx.user();
      for (const body of [
        practiceResult({ wpm: 50 }),
        practiceResult({ wpm: 70 }),
        practiceResult({ wpm: 40, mode: 'WORDS', submode: 25 }),
      ]) {
        await ctx
          .http()
          .post('/api/result')
          .set(bearer(user.token))
          .send(body)
          .expect(201);
      }
      const bests = (
        await ctx
          .http()
          .get('/api/result/me/bests')
          .set(bearer(user.token))
          .expect(200)
      ).body.data;
      expect(bests.map(b => [b.mode, b.submode, b.wpm]).sort()).toEqual([
        ['TIME', 30, 70],
        ['WORDS', 25, 40],
      ]);
    });

    it('pushes a live notification when a badge is unlocked', async () => {
      const user = await ctx.user();
      const socket = io(`${ctx.url}/notifications`, {
        transports: ['websocket'],
        auth: { token: user.token },
        reconnection: false,
        forceNew: true,
      });
      try {
        await new Promise((resolve, reject) => {
          socket.once('connect', () => resolve(undefined));
          socket.once('connect_error', reject);
        });
        const pushed = new Promise(resolve =>
          socket.once('notification:changed', () => resolve(undefined)),
        );
        await ctx
          .http()
          .post('/api/result')
          .set(bearer(user.token))
          .send(practiceResult())
          .expect(201);
        await pushed;
      } finally {
        socket.disconnect();
      }
    });
  });
});
