import { io } from 'socket.io-client';
import { bearer, createTestContext, TestContext } from './helpers';
import { LANGUAGES } from '../../src/shared/types/types.config';
import { practiceResult } from '../fixtures/practice-result';

describe('Hudson API (e2e)', () => {
  let ctx: TestContext;

  /** Picks a username (handles are random at sign-up). */
  const handle = (user: { token: string }, username: string) =>
    ctx
      .http()
      .patch('/api/user/me/username')
      .set(bearer(user.token))
      .send({ username })
      .expect(200);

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
      await ctx.prisma.user.create({
        data: { email: 'taken@example.test', username: 'taken_user' },
      });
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
      const user = await ctx.user({ emailVerified: false });
      const created = await ctx
        .http()
        .post('/api/result')
        .set(bearer(user.token))
        .send(practiceResult())
        .expect(201);
      // 60 WPM at 97% over 30s: speed tiers up to 60, accuracy, first lap.
      const keys = created.body.data.newBadges.map(b => b.key).sort();
      expect(keys).toEqual([
        'practice_1_test',
        'practice_30_wpm',
        'practice_40_wpm',
        'practice_50_wpm',
        'practice_60_wpm',
        'practice_95_accuracy',
      ]);
      expect(keys).not.toContain('practice_70_wpm');

      const me = (await ctx.http().get('/api/user/me').set(bearer(user.token)))
        .body.data;
      const badgeXp = me.UserAchievement.reduce(
        (sum: number, a: { Badge: { xp: number } }) => sum + a.Badge.xp,
        0,
      );
      expect(me.UserData).toMatchObject({
        personalBest: 60,
        completedTests: 1,
        timeSpent: 30_000,
        xp: 10 + badgeXp,
      });
      expect(me.UserAchievement).toHaveLength(keys.length);

      const unread = await ctx
        .http()
        .get('/api/notification/unread-count')
        .set(bearer(user.token));
      // One per badge, plus reaching a new level.
      expect(unread.body.data.count).toBe(keys.length + 1);
      const kinds = (
        await ctx.http().get('/api/notification').set(bearer(user.token))
      ).body.data.map((n: { kind: string }) => n.kind);
      expect(kinds).toContain('level_up');
      expect(kinds.filter((k: string) => k.startsWith('badge_'))).toHaveLength(
        keys.length,
      );
    });

    it('derives streaks, endurance and friend badges', async () => {
      const user = await ctx.user();
      const id = (await ctx.http().get('/api/user/me').set(bearer(user.token)))
        .body.data.id;
      // Three consecutive days of results, one of them a 120-second test.
      for (const [daysAgo, submode] of [
        [2, 30],
        [1, 30],
        [0, 120],
      ]) {
        await ctx.prisma.result.create({
          data: {
            ...practiceResult({ submode }),
            keySpacing: [],
            keyDuration: [],
            userId: id,
            createdAt: new Date(Date.now() - daysAgo * 86_400_000),
          },
        });
      }
      await ctx
        .http()
        .post('/api/result')
        .set(bearer(user.token))
        .send(practiceResult())
        .expect(201);
      const me = (await ctx.http().get('/api/user/me').set(bearer(user.token)))
        .body.data;
      const owned = me.UserAchievement.map(
        (a: { Badge: { key: string } }) => a.Badge.key,
      );
      expect(owned).toEqual(
        expect.arrayContaining(['streak_3', 'endurance_120s']),
      );
      expect(owned).not.toContain('streak_7');

      const badges = (await ctx.http().get('/api/badge')).body.data;
      expect(badges.length).toBeGreaterThanOrEqual(45);
      expect(badges[0].key).toBe('practice_30_wpm');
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

    it('stores detailed metrics', async () => {
      const user = await ctx.user();
      const body = practiceResult({ consistency: 81.5, burst: 140 });
      const detailed = (
        await ctx
          .http()
          .post('/api/result')
          .set(bearer(user.token))
          .send(body)
          .expect(201)
      ).body.data;
      expect(detailed).toMatchObject({
        consistency: 81.5,
        burst: 140,
        charStats: body.charStats,
        errorSeries: body.errorSeries,
        flagged: false,
      });
    });

    it('requires the character counts the speeds are checked against', async () => {
      const user = await ctx.user();
      const legacy: Record<string, unknown> = practiceResult();
      delete legacy.charStats;
      await ctx
        .http()
        .post('/api/result')
        .set(bearer(user.token))
        .send(legacy)
        .expect(400);
    });

    it('accepts custom lengths, up to an hour', async () => {
      const user = await ctx.user();
      for (const custom of [
        { mode: 'TIME', submode: 3600, duration: 3_600_000 },
        { mode: 'WORDS', submode: 7 },
      ]) {
        await ctx
          .http()
          .post('/api/result')
          .set(bearer(user.token))
          .send(practiceResult(custom))
          .expect(201);
      }
      await ctx
        .http()
        .patch('/api/configuration/me')
        .set(bearer(user.token))
        .send({ time: 600, words: 333 })
        .expect(200);
    });

    it('rejects invalid and implausible results', async () => {
      const user = await ctx.user();
      for (const bad of [
        { wpm: 900 },
        { accuracy: 101 },
        { submode: 2 },
        { mode: 'WORDS', submode: 5000 },
        { submode: 7.5 },
        { testLanguage: 'klingon' },
        { duration: 0 },
        { userId: 'someone-else' },
        { consistency: 120 },
        { errorSeries: [1, -1] },
        { wpmSeries: Array(3661).fill(1) },
        { charStats: { correct: 1 } },
      ]) {
        await ctx
          .http()
          .post('/api/result')
          .set(bearer(user.token))
          .send({ ...practiceResult(), ...bad })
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
      expect(board[0]).toHaveProperty('consistency');
      expect(board[0]).toHaveProperty('xp');

      // Board summary, with your own rank when signed in.
      const summary = (
        await ctx
          .http()
          .get(
            '/api/result/leaderboard/summary?mode=TIME&submode=30&language=english',
          )
          .expect(200)
      ).body.data;
      expect(summary).toMatchObject({
        typists: 2,
        median: 75,
        top: 80,
        me: null,
      });
      const mine = (
        await ctx
          .http()
          .get(
            '/api/result/leaderboard/summary?mode=TIME&submode=30&language=english',
          )
          .set(bearer(b.token))
      ).body.data;
      expect(mine.me).toMatchObject({ rank: 2, wpm: 70 });
    });
  });

  describe('result integrity', () => {
    const board = async () =>
      (
        await ctx
          .http()
          .get('/api/result/leaderboard?mode=TIME&submode=30&language=english')
      ).body.data.map((e: { wpm: number }) => e.wpm);

    it('rejects results whose numbers do not add up', async () => {
      const user = await ctx.user();
      const honest = practiceResult({ wpm: 60 });
      for (const forged of [
        { ...honest, wpm: 140 },
        { ...honest, accuracy: 100 },
        { ...honest, keySpacing: [100, 100] },
      ]) {
        const res = await ctx
          .http()
          .post('/api/result')
          .set(bearer(user.token))
          .send(forged)
          .expect(400);
        expect(JSON.stringify(res.body)).toContain('implausible');
      }
      expect(await ctx.prisma.result.count()).toBe(0);
    });

    it('keeps scripted-looking results for their owner but never ranks them', async () => {
      const user = await ctx.user();
      const saved = (
        await ctx
          .http()
          .post('/api/result')
          .set(bearer(user.token))
          .send(practiceResult({ wpm: 180, rhythm: 'robot' }))
          .expect(201)
      ).body.data;
      expect(saved).toMatchObject({
        flagged: true,
        flagReason: 'mechanical rhythm',
      });
      expect(await board()).toEqual([]);
      const bests = (
        await ctx.http().get('/api/result/me/bests').set(bearer(user.token))
      ).body.data;
      expect(bests).toEqual([]);
    });

    it('only ranks verified accounts', async () => {
      const unverified = await ctx.user({ emailVerified: false });
      const verified = await ctx.user();
      for (const [user, wpm] of [
        [unverified, 90],
        [verified, 60],
      ] as const) {
        await ctx
          .http()
          .post('/api/result')
          .set(bearer(user.token))
          .send(practiceResult({ wpm }))
          .expect(201);
      }
      expect(await board()).toEqual([60]);
    });

    it('limits how many results one user saves per minute', async () => {
      const previous = process.env.RESULT_RATE_LIMIT_PER_MINUTE;
      process.env.RESULT_RATE_LIMIT_PER_MINUTE = '3';
      try {
        const user = await ctx.user();
        const other = await ctx.user();
        for (let i = 0; i < 3; i++) {
          await ctx
            .http()
            .post('/api/result')
            .set(bearer(user.token))
            .send(practiceResult())
            .expect(201);
        }
        await ctx
          .http()
          .post('/api/result')
          .set(bearer(user.token))
          .send(practiceResult())
          .expect(429);
        // Someone else (e.g. on the same network) is unaffected.
        await ctx
          .http()
          .post('/api/result')
          .set(bearer(other.token))
          .send(practiceResult())
          .expect(201);
      } finally {
        if (previous === undefined)
          delete process.env.RESULT_RATE_LIMIT_PER_MINUTE;
        else process.env.RESULT_RATE_LIMIT_PER_MINUTE = previous;
      }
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
      for (const avatar of ['preset:ember', 'https://example.com/a.png', '']) {
        await ctx
          .http()
          .patch('/api/user-data/me')
          .set(bearer(user.token))
          .send({ avatar })
          .expect(200);
      }
      for (const avatar of ['preset:Bad!', 'http://example.com/a.png']) {
        await ctx
          .http()
          .patch('/api/user-data/me')
          .set(bearer(user.token))
          .send({ avatar })
          .expect(400);
      }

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
        .send({ time: 3 })
        .expect(400);
    });

    it('never shows the email: no name means the handle is the display name', async () => {
      const sub = 'no-name-user';
      const token = await ctx.sign({
        sub,
        email: 'private.person@example.test',
        emailVerified: true,
      });
      const me = (await ctx.http().get('/api/user/me').set(bearer(token))).body
        .data;
      expect(me.username).not.toContain('private');
      expect(me.UserData.displayName).toBe(me.username);
    });

    it('serves public profiles by id or username, and badges without login', async () => {
      const user = await ctx.user({ name: 'Sally Carrera' });
      await handle(user, 'sally_carrera');
      const me = (await ctx.http().get('/api/user/me').set(bearer(user.token)))
        .body.data;
      expect(me.username).toBe('sally_carrera');

      for (const handle of [me.id, 'sally_carrera', '@Sally_Carrera']) {
        const profile = (
          await ctx
            .http()
            .get(`/api/user/${encodeURIComponent(handle)}`)
            .expect(200)
        ).body.data;
        expect(profile.UserData.displayName).toBe('Sally Carrera');
        expect(profile.username).toBe('sally_carrera');
        expect(profile).not.toHaveProperty('email');
      }
      await ctx.http().get('/api/user/nobody_here').expect(404);

      const badges = (await ctx.http().get('/api/badge').expect(200)).body.data;
      expect(badges.length).toBeGreaterThanOrEqual(5);
    });

    it('generates unique usernames and lets users change them', async () => {
      const a = await ctx.user({ name: 'Doc Hudson' });
      const b = await ctx.user({ name: 'Doc Hudson' });
      const c = await ctx.user({ name: 'ሰላም', email: 'x1@example.test' });
      // Sequential: concurrent sign-ups may claim the base name in either order.
      const usernames: string[] = [];
      for (const u of [a, b, c]) {
        usernames.push(
          (await ctx.http().get('/api/user/me').set(bearer(u.token))).body.data
            .username,
        );
      }
      // Random Reddit-style handles: nothing from the name or the email.
      for (const name of usernames) {
        expect(name).toMatch(/^[a-z]+_[a-z]+_\d{4}$/);
        expect(name).not.toContain('doc');
        expect(name).not.toContain('x1');
      }
      expect(new Set(usernames).size).toBe(3);
      await handle(a, 'doc_hudson');

      const check = (u: string, token = b.token) =>
        ctx
          .http()
          .get(`/api/user/username-available?u=${encodeURIComponent(u)}`)
          .set(bearer(token))
          .then(r => r.body.data);
      expect(await check('doc_hudson')).toMatchObject({ available: false });
      expect(await check('doc_hudson', a.token)).toMatchObject({
        available: true,
      });
      expect(await check('no')).toMatchObject({ valid: false });
      expect(await check('doc4')).toMatchObject({ valid: false }); // under 5
      expect(await check('Hudson_Hornet')).toMatchObject({
        username: 'hudson_hornet',
        available: true,
      });

      await ctx
        .http()
        .patch('/api/user/me/username')
        .set(bearer(b.token))
        .send({ username: 'doc_hudson' })
        .expect(409);
      await ctx
        .http()
        .patch('/api/user/me/username')
        .set(bearer(b.token))
        .send({ username: 'bad name!' })
        .expect(400);
      const changed = (
        await ctx
          .http()
          .patch('/api/user/me/username')
          .set(bearer(b.token))
          .send({ username: '@Hudson_Hornet' })
          .expect(200)
      ).body.data;
      expect(changed.username).toBe('hudson_hornet');
    });

    it('friend requests, notifications and invite search', async () => {
      const sally = await ctx.user({ name: 'Sally' });
      const mater = await ctx.user({ name: 'Mater' });
      const stranger = await ctx.user({ name: 'Stranger Danger' });
      await handle(sally, 'sally');
      await handle(mater, 'mater');
      await handle(stranger, 'stranger_danger');
      const ids: Record<string, string> = {};
      for (const [key, u] of Object.entries({ sally, mater, stranger })) {
        ids[key] = (
          await ctx.http().get('/api/user/me').set(bearer(u.token))
        ).body.data.id;
      }
      const search = (token: string, q: string) =>
        ctx
          .http()
          .get(`/api/user/invite-search?q=${encodeURIComponent(q)}`)
          .set(bearer(token))
          .expect(200)
          .then(r => r.body.data);

      // Strangers are only found by their exact username.
      expect(await search(mater.token, 'str')).toEqual({
        friends: [],
        exact: null,
      });
      expect(
        (await search(mater.token, 'stranger_danger')).exact,
      ).toMatchObject({ id: ids.stranger, username: 'stranger_danger' });
      expect((await search(mater.token, 'mater')).exact).toBeNull();

      const sent = (
        await ctx
          .http()
          .post('/api/friend/request')
          .set(bearer(mater.token))
          .send({ username: '@Sally' })
          .expect(201)
      ).body.data;
      expect(sent.status).toBe('outgoing');
      await ctx
        .http()
        .post('/api/friend/request')
        .set(bearer(mater.token))
        .send({ username: 'mater' })
        .expect(400);

      const sallyList = (
        await ctx.http().get('/api/friend').set(bearer(sally.token))
      ).body.data;
      expect(sallyList.incoming).toHaveLength(1);
      expect(sallyList.incoming[0].user.username).toBe('mater');
      const notes = (
        await ctx.http().get('/api/notification').set(bearer(sally.token))
      ).body.data;
      expect(notes[0]).toMatchObject({
        title: 'Friend request',
        targetUrl: '/u/mater',
      });

      // Only the recipient can accept.
      await ctx
        .http()
        .post(`/api/friend/${sent.friendshipId}/accept`)
        .set(bearer(stranger.token))
        .expect(404);
      await ctx
        .http()
        .post(`/api/friend/${sent.friendshipId}/accept`)
        .set(bearer(sally.token))
        .expect(201);

      expect(
        (
          await ctx
            .http()
            .get(`/api/friend/with/${ids.mater}`)
            .set(bearer(sally.token))
        ).body.data,
      ).toEqual({ status: 'friends', friendshipId: sent.friendshipId });

      const friends = await search(mater.token, '');
      expect(
        friends.friends.map((f: { username: string }) => f.username),
      ).toEqual(['sally']);
      expect((await search(mater.token, 'sa')).friends).toHaveLength(1);

      await ctx
        .http()
        .delete(`/api/friend/${sent.friendshipId}`)
        .set(bearer(sally.token))
        .expect(200);
      expect((await search(mater.token, '')).friends).toEqual([]);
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

  describe('account data and preferences', () => {
    const me = async (token: string) =>
      (await ctx.http().get('/api/user/me').set(bearer(token))).body.data;

    it("deleting your account keeps other racers' results and drops your chat", async () => {
      const host = await ctx.user();
      const guest = await ctx.user();
      const [hostId, guestId] = [
        (await me(host.token)).id,
        (await me(guest.token)).id,
      ];
      const race = await ctx.prisma.race.create({
        data: {
          name: 'Shared',
          subMode: 25,
          language: 'english',
          startTime: new Date(),
          status: 'FINISHED',
          participants: [hostId, guestId],
          userId: hostId,
        },
      });
      await ctx.prisma.raceResult.createMany({
        data: [hostId, guestId].map((userId, i) => ({
          raceId: race.id,
          userId,
          wordsTyped: 25,
          completionTime: 20_000 + i,
          wpm: 60,
          accuracy: 98,
          rank: i + 1,
        })),
      });
      await ctx.prisma.message.create({
        data: { content: 'gg', senderId: hostId, raceId: race.id },
      });
      await ctx.prisma.growthEvent.create({
        data: { kind: 'race_created', userId: hostId, raceId: race.id },
      });

      await ctx
        .http()
        .delete('/api/user/me')
        .set(bearer(host.token))
        .expect(200);

      const kept = await ctx.prisma.race.findUniqueOrThrow({
        where: { id: race.id },
      });
      expect(kept).toMatchObject({ userId: guestId, participants: [guestId] });
      expect(
        await ctx.prisma.raceResult.count({ where: { userId: guestId } }),
      ).toBe(1);
      expect(await ctx.prisma.message.count()).toBe(0);
      expect(
        await ctx.prisma.growthEvent.count({ where: { userId: hostId } }),
      ).toBe(0);
      // Kept for the weekly numbers, without the user.
      expect(
        await ctx.prisma.growthEvent.count({
          where: { raceId: race.id, userId: null },
        }),
      ).toBe(1);
    });

    it('exports everything kept about you, without secrets', async () => {
      const user = await ctx.user();
      await ctx
        .http()
        .post('/api/result')
        .set(bearer(user.token))
        .send(practiceResult())
        .expect(201);
      const data = (
        await ctx
          .http()
          .get('/api/user/me/export')
          .set(bearer(user.token))
          .expect(200)
      ).body.data;
      expect(data.Result).toHaveLength(1);
      expect(data.UserAchievement.length).toBeGreaterThan(0);
      expect(data.Notification.length).toBeGreaterThan(0);
      expect(data).toHaveProperty('chatMessages');
      expect(data).not.toHaveProperty('passwordHash');
      expect(data).not.toHaveProperty('betterAuthSubject');
    });

    it('hides notifications from muted groups', async () => {
      const user = await ctx.user();
      await ctx
        .http()
        .post('/api/result')
        .set(bearer(user.token))
        .send(practiceResult())
        .expect(201);
      const unread = async () =>
        (
          await ctx
            .http()
            .get('/api/notification/unread-count')
            .set(bearer(user.token))
        ).body.data.count;
      expect(await unread()).toBeGreaterThan(0);

      const saved = await ctx
        .http()
        .patch('/api/user/me/preferences')
        .set(bearer(user.token))
        .send({ mutedNotifications: ['progress'] })
        .expect(200);
      expect(saved.body.data.mutedNotifications).toEqual(['progress']);
      expect(await unread()).toBe(0);
      expect((await me(user.token)).mutedNotifications).toEqual(['progress']);

      await ctx
        .http()
        .patch('/api/user/me/preferences')
        .set(bearer(user.token))
        .send({ mutedNotifications: ['everything'] })
        .expect(400);
    });
  });

  describe('daily challenge, badge progress and improvement', () => {
    const today = async (token?: string) => {
      const req = ctx.http().get('/api/daily/today?language=english');
      if (token) req.set(bearer(token));
      return (await req.expect(200)).body.data;
    };
    const daily = (
      d: { id: string; words: number },
      overrides: Record<string, unknown> = {},
    ) =>
      practiceResult({
        kind: 'daily',
        dailyId: d.id,
        mode: 'WORDS',
        submode: d.words,
        duration: 20_000,
        ...overrides,
      });

    it("ranks each typist's first attempt at today's text", async () => {
      const a = await ctx.user({ name: 'Alpha' });
      const b = await ctx.user({ name: 'Bravo' });
      const [first, again] = await Promise.all([today(), today()]);
      expect(again.id).toBe(first.id); // one challenge per day, even at once
      expect(first.words).toBe(30);

      const post = (token: string, body: Record<string, unknown>) =>
        ctx.http().post('/api/result').set(bearer(token)).send(body);
      await post(a.token, daily(first, { wpm: 60 })).expect(201);
      await post(a.token, daily(first, { wpm: 99 })).expect(201); // retry
      await post(b.token, daily(first, { wpm: 70 })).expect(201);

      const board = (
        await ctx.http().get(`/api/daily/${first.id}/board`).expect(200)
      ).body.data;
      expect(board.map(e => [e.rank, e.displayName, e.wpm])).toEqual([
        [1, 'Bravo', 70],
        [2, 'Alpha', 60],
      ]);
      const mine = await today(a.token);
      expect(mine.me).toMatchObject({ attempts: 2, rank: 2, wpm: 60 });
      expect(mine.entrants).toBe(2);

      // Daily runs don't count on the regular boards.
      const regular = (
        await ctx
          .http()
          .get('/api/result/leaderboard?mode=WORDS&submode=30&language=english')
      ).body.data;
      expect(regular).toEqual([]);

      // Wrong length, or no challenge: rejected.
      await post(a.token, daily(first, { submode: 25 })).expect(400);
      await post(a.token, daily({ ...first, id: undefined })).expect(400);
    });

    it('keeps a daily streak, merges a device streak, and shares the day', async () => {
      const user = await ctx.user({ name: 'Streaker' });
      const d = await today();
      const yesterday = new Date(Date.now() - 86_400_000)
        .toISOString()
        .slice(0, 10);
      // Played yesterday on another device (signed out), today here.
      const merged = await ctx
        .http()
        .post('/api/daily/streak/merge')
        .set(bearer(user.token))
        .send({ dates: [yesterday, '2999-01-01', 'nope'] })
        .expect(201);
      expect(merged.body.data).toMatchObject({ current: 1, best: 1 });

      const saved = (
        await ctx
          .http()
          .post('/api/result')
          .set(bearer(user.token))
          .send(daily(d, { wpm: 64, shared: true }))
          .expect(201)
      ).body.data;
      const streak = (
        await ctx
          .http()
          .get('/api/daily/streak/me')
          .set(bearer(user.token))
          .expect(200)
      ).body.data;
      expect(streak).toMatchObject({ current: 2, playedToday: true });
      expect((await today(user.token)).me.streak.current).toBe(2);

      await ctx
        .http()
        .post(`/api/result/${saved.id}/share`)
        .set(bearer(user.token))
        .expect(201);
      const shared = (
        await ctx.http().get(`/api/result/${saved.id}/public`).expect(200)
      ).body.data;
      expect(shared.daily).toMatchObject({
        date: d.date,
        counted: true,
        rank: 1,
        entrants: 1,
        streak: 2,
      });

      const day = (
        await ctx
          .http()
          .get(`/api/daily/day?date=${d.date}&language=english`)
          .expect(200)
      ).body.data;
      expect(day).toMatchObject({ id: d.id, entrants: 1, words: 30 });
      await ctx
        .http()
        .get('/api/daily/day?date=2001-01-01&language=english')
        .expect(404);
    });

    it('shows how close you are to each badge', async () => {
      const user = await ctx.user();
      for (let i = 0; i < 3; i++) {
        await ctx
          .http()
          .post('/api/result')
          .set(bearer(user.token))
          .send(practiceResult({ wpm: 45 }))
          .expect(201);
      }
      const progress = (
        await ctx
          .http()
          .get('/api/user/me/badge-progress')
          .set(bearer(user.token))
          .expect(200)
      ).body.data;
      expect(progress.practice_10_tests).toEqual({
        current: 3,
        target: 10,
        metric: 'tests',
        earned: false,
      });
      expect(progress.practice_40_wpm).toMatchObject({ earned: true });
      expect(progress.practice_50_wpm).toEqual({
        current: 45,
        target: 50,
        metric: 'bestWpm',
        earned: false,
      });
    });

    it('compares keys in your first and latest tests', async () => {
      const user = await ctx.user();
      const early = await ctx.http().get('/api/dashboard/me/improvement');
      expect(early.status).toBe(401);
      for (let i = 0; i < 9; i++) {
        // e: slow and sloppy at first, quick and clean later.
        const late = i >= 6;
        await ctx
          .http()
          .post('/api/result')
          .set(bearer(user.token))
          .send(
            practiceResult({
              keyStats: {
                e: late ? [40, 1, 4000, 39] : [40, 8, 8000, 32],
                q: [2, 0, 400, 2],
              },
            }),
          )
          .expect(201);
      }
      const result = (
        await ctx
          .http()
          .get('/api/dashboard/me/improvement')
          .set(bearer(user.token))
          .expect(200)
      ).body.data;
      expect(result).toMatchObject({
        language: 'english',
        tests: 9,
        window: 3,
      });
      const e = result.keys.find((k: { key: string }) => k.key === 'e');
      expect(e.before).toEqual({ latency: 250, errorRate: 20 });
      expect(e.after.latency).toBeLessThan(110);
      expect(e.latencyChange).toBeLessThan(-140);
      expect(e.errorChange).toBeLessThan(-15);
      // Too few presses of q to say anything.
      expect(result.keys.some((k: { key: string }) => k.key === 'q')).toBe(
        false,
      );
    });
  });

  describe('verification, walkthrough and feedback', () => {
    const me = async (token: string) =>
      (await ctx.http().get('/api/user/me').set(bearer(token))).body.data;
    const badgeKeys = (user: {
      UserAchievement: { Badge: { key: string } }[];
    }) => user.UserAchievement.map(a => a.Badge.key);

    it('verifying the email earns the Verified badge', async () => {
      const unverified = await ctx.user({ emailVerified: false });
      expect(badgeKeys(await me(unverified.token))).not.toContain(
        'email_verified',
      );
      // Same account, now verified (the next token says so).
      const verified = await ctx.user({
        sub: unverified.sub,
        email: unverified.email,
        emailVerified: true,
      });
      await me(verified.token);
      await new Promise(r => setTimeout(r, 300));
      const after = await me(verified.token);
      expect(after.verified).toBe(true);
      expect(badgeKeys(after)).toContain('email_verified');
      // Accounts that arrive verified (e.g. Google) get it straight away.
      const google = await ctx.user();
      await me(google.token);
      await new Promise(r => setTimeout(r, 300));
      expect(badgeKeys(await me(google.token))).toContain('email_verified');
    });

    it('turning on two-factor earns the Locked In badge', async () => {
      const user = await ctx.user({ twoFactorEnabled: false });
      expect(badgeKeys(await me(user.token))).not.toContain('two_factor');
      const secured = await ctx.user({
        sub: user.sub,
        email: user.email,
        twoFactorEnabled: true,
      });
      const after = await me(secured.token);
      expect(after.twoFactor).toBe(true);
      expect(badgeKeys(await me(secured.token))).toContain('two_factor');
    });

    it('remembers the walkthrough per account', async () => {
      const user = await ctx.user();
      expect((await me(user.token)).tourDoneAt).toBeNull();
      await ctx
        .http()
        .patch('/api/user/me/preferences')
        .set(bearer(user.token))
        .send({ tourDone: true })
        .expect(200);
      expect((await me(user.token)).tourDoneAt).toBeTruthy();
      await ctx
        .http()
        .patch('/api/user/me/preferences')
        .set(bearer(user.token))
        .send({ tourDone: false })
        .expect(200);
      expect((await me(user.token)).tourDoneAt).toBeNull();
    });

    it('takes feedback from anyone; only admins read it', async () => {
      const previous = process.env.ADMIN_EMAILS;
      const admin = await ctx.user({ email: 'boss@example.test' });
      process.env.ADMIN_EMAILS = 'boss@example.test';
      try {
        const user = await ctx.user({ email: 'fan@example.test' });
        await ctx
          .http()
          .post('/api/feedback')
          .send({
            kind: 'bug',
            message: 'Caret jumps on Safari',
            page: '/typing/practice',
            email: 'anon@example.test',
          })
          .expect(201);
        await ctx
          .http()
          .post('/api/feedback')
          .set(bearer(user.token))
          .send({ kind: 'idea', message: 'Add a Dvorak lesson track' })
          .expect(201);
        await ctx
          .http()
          .post('/api/feedback')
          .send({ kind: 'rant', message: 'hello there' })
          .expect(400);

        await ctx
          .http()
          .get('/api/feedback')
          .set(bearer(user.token))
          .expect(403);
        const inbox = (
          await ctx
            .http()
            .get('/api/feedback')
            .set(bearer(admin.token))
            .expect(200)
        ).body.data;
        expect(inbox.map((f: { kind: string }) => f.kind)).toEqual([
          'idea',
          'bug',
        ]);
        expect(inbox[0]).toMatchObject({ email: 'fan@example.test' });
        expect(inbox[1]).toMatchObject({
          email: 'anon@example.test',
          page: '/typing/practice',
        });
        await ctx
          .http()
          .patch(`/api/feedback/${inbox[1].id}`)
          .set(bearer(admin.token))
          .send({ status: 'done' })
          .expect(200);
        const open = (
          await ctx.http().get('/api/feedback').set(bearer(admin.token))
        ).body.data;
        expect(open).toHaveLength(1);
      } finally {
        if (previous === undefined) delete process.env.ADMIN_EMAILS;
        else process.env.ADMIN_EMAILS = previous;
      }
    });
  });

  describe('actionable notifications', () => {
    const list = async (token: string) =>
      (await ctx.http().get('/api/notification').set(bearer(token)).expect(200))
        .body.data as {
        id: string;
        kind: string;
        action?: { type: string; state: string };
      }[];
    const act = (token: string, id: string, what: 'accept' | 'decline') =>
      ctx.http().post(`/api/notification/${id}/${what}`).set(bearer(token));
    const idOf = async (token: string) =>
      (await ctx.http().get('/api/user/me').set(bearer(token))).body.data.id;

    it('accepts or declines friend requests from the notification', async () => {
      const [ann, ben, cat] = await Promise.all([
        ctx.user(),
        ctx.user(),
        ctx.user(),
      ]);
      await handle(ann, 'ann_racer');
      for (const from of [ben, cat]) {
        await ctx
          .http()
          .post('/api/friend/request')
          .set(bearer(from.token))
          .send({ username: 'ann_racer' })
          .expect(201);
      }
      const [fromCat, fromBen] = (await list(ann.token)).filter(
        n => n.kind === 'friend_request',
      );
      expect(fromBen.action).toEqual({
        type: 'friend_request',
        state: 'pending',
      });

      // Someone else can't act on Ann's notification.
      await act(ben.token, fromBen.id, 'accept').expect(404);

      expect(
        (await act(ann.token, fromBen.id, 'accept').expect(200)).body.data,
      ).toMatchObject({ state: 'accepted' });
      await act(ann.token, fromCat.id, 'decline').expect(200);
      const after = await list(ann.token);
      expect(after.find(n => n.id === fromBen.id)?.action?.state).toBe(
        'accepted',
      );
      expect(after.find(n => n.id === fromCat.id)?.action?.state).toBe(
        'declined',
      );
      const friends = (
        await ctx.http().get('/api/friend').set(bearer(ann.token))
      ).body.data;
      expect(friends.friends).toHaveLength(1);
      expect(friends.incoming).toHaveLength(0);
    });

    it('joins or declines race invites, and dismisses notifications', async () => {
      const host = await ctx.user();
      // Unverified: no Verified badge notification in their lists.
      const [joiner, decliner] = await Promise.all([
        ctx.user({ emailVerified: false }),
        ctx.user({ emailVerified: false }),
      ]);
      const ids = [await idOf(joiner.token), await idOf(decliner.token)];
      const race = (
        await ctx
          .http()
          .post('/api/race')
          .set(bearer(host.token))
          .send({ template: 'classic', isPublic: false })
          .expect(201)
      ).body.data;
      await ctx
        .http()
        .post(`/api/race/${race.id}/invite`)
        .set(bearer(host.token))
        .send({ userIds: ids })
        .expect(201);

      const [joinInvite] = await list(joiner.token);
      expect(joinInvite.action).toEqual({
        type: 'race_invite',
        state: 'pending',
      });
      expect(
        (await act(joiner.token, joinInvite.id, 'accept').expect(200)).body
          .data,
      ).toMatchObject({
        state: 'joined',
        targetUrl: `/typing/race/${race.id}`,
      });
      expect((await list(joiner.token))[0].action.state).toBe('joined');

      const [declineInvite] = await list(decliner.token);
      await act(decliner.token, declineInvite.id, 'decline').expect(200);
      expect((await list(decliner.token))[0].action.state).toBe('declined');
      const stored = await ctx.prisma.race.findUniqueOrThrow({
        where: { id: race.id },
      });
      expect(stored.participants).toContain(ids[0]);
      expect(stored.invitedUsers).not.toContain(ids[1]);

      // Dismissed notifications are gone; other people's can't be touched.
      await ctx
        .http()
        .delete(`/api/notification/${declineInvite.id}`)
        .set(bearer(joiner.token))
        .expect(200)
        .expect(r => expect(r.body.data.dismissed).toBe(false));
      await ctx
        .http()
        .delete(`/api/notification/${declineInvite.id}`)
        .set(bearer(decliner.token))
        .expect(200);
      expect(await list(decliner.token)).toHaveLength(0);
    });
  });

  describe('stats, bests and live notifications', () => {
    it('serves public site stats with a podium', async () => {
      const fast = await ctx.user({ name: 'Fast' });
      const slow = await ctx.user({ name: 'Slow' });
      let characters = 0;
      for (const [user, wpm] of [
        [fast, 120],
        [fast, 90],
        [slow, 40],
      ] as const) {
        const body = practiceResult({ wpm, accuracy: 96 });
        characters += body.charactersTotal;
        await ctx
          .http()
          .post('/api/result')
          .set(bearer(user.token))
          .send(body)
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
      // Live landing metrics.
      expect(stats).toMatchObject({
        testsToday: 3,
        wordsTyped: Math.round(characters / 5),
        fastestToday: { displayName: 'Fast', wpm: 120 },
        avgAccuracyToday: 96,
        languages: LANGUAGES.length,
        live: { racing: 0, open: 0, racersOnline: 0 },
      });
      expect(stats.testsPerHour).toHaveLength(24);
      expect(stats.testsPerHour[23]).toBe(3);
      expect(stats.recentPbs.map(p => p.wpm)).toEqual([40, 120]);
    });

    it('keeps running key and letter-pair stats for Smart practice', async () => {
      const user = await ctx.user();
      const post = (body: Record<string, unknown>) =>
        ctx
          .http()
          .post('/api/result')
          .set(bearer(user.token))
          .send(practiceResult(body));
      const first = (
        await post({
          keyStats: { a: [100, 2, 15000, 98], q: [20, 8, 6000, 12] },
          bigramStats: { qu: [10, 4, 3000, 6] },
        }).expect(201)
      ).body.data;
      await post({ keyStats: { a: [50, 1, 7000, 49] } }).expect(201);

      const keys = (
        await ctx.http().get('/api/stats/me/keys').set(bearer(user.token))
      ).body.data;
      expect(keys.find((k: { key: string }) => k.key === 'a')).toMatchObject({
        attempts: 150,
        misses: 3,
        latencyCount: 147,
      });

      const weak = (
        await ctx.http().get('/api/stats/me/weakness').set(bearer(user.token))
      ).body.data;
      expect(weak.keystrokes).toBe(170);
      expect(weak.keys[0].key).toBe('q');
      expect(weak.bigrams[0]).toMatchObject({ key: 'qu' });

      // Deleting a result takes its counts back out.
      await ctx
        .http()
        .delete(`/api/result/${first.id}`)
        .set(bearer(user.token))
        .expect(200);
      const after = (
        await ctx.http().get('/api/stats/me/keys').set(bearer(user.token))
      ).body.data;
      expect(after).toEqual([
        expect.objectContaining({ key: 'a', attempts: 50, misses: 1 }),
      ]);

      // Guest stats merge in once after signing in.
      const merged = (
        await ctx
          .http()
          .post('/api/stats/me/merge')
          .set(bearer(user.token))
          .send({ language: 'english', keyStats: { z: [10, 5, 2000, 5] } })
          .expect(201)
      ).body.data;
      expect(merged.keystrokes).toBe(60);

      for (const bad of [
        { keyStats: { a: [1, 2, 0, 0] } }, // more misses than attempts
        { keyStats: { abc: [1, 0, 0, 0] } }, // not a single key
        { keyStats: { a: [1, 0, 0] } },
        { bigramStats: 'nope' },
      ]) {
        await post(bad).expect(400);
      }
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

    it('drills and lessons are saved but never count as bests', async () => {
      const user = await ctx.user();
      const post = (body: Record<string, unknown>) =>
        ctx
          .http()
          .post('/api/result')
          .set(bearer(user.token))
          .send(practiceResult(body));
      await post({ wpm: 60, kind: 'adaptive' }).expect(201);
      await post({ wpm: 150, kind: 'drill' }).expect(201);
      await post({ wpm: 140, kind: 'lesson' }).expect(201);
      await post({ wpm: 99, kind: 'cheat' }).expect(400);

      const bests = (
        await ctx.http().get('/api/result/me/bests').set(bearer(user.token))
      ).body.data;
      expect(bests.map(b => b.wpm)).toEqual([60]);
      const me = (await ctx.http().get('/api/user/me').set(bearer(user.token)))
        .body.data;
      expect(me.UserData.personalBest).toBe(60);
      const board = (
        await ctx
          .http()
          .get('/api/result/leaderboard?mode=TIME&submode=30&language=english')
      ).body.data;
      expect(board.some(e => e.wpm >= 140)).toBe(false);

      // All four count as practice today.
      const today = (
        await ctx.http().get('/api/stats/me/today').set(bearer(user.token))
      ).body.data;
      expect(today).toMatchObject({ tests: 3, streak: 1 });
    });

    it('stores lesson progress per language', async () => {
      const user = await ctx.user();
      const lessons = () =>
        ctx
          .http()
          .get('/api/stats/me/lessons?language=spanish')
          .set(bearer(user.token));
      expect((await lessons()).body.data).toMatchObject({ unlocked: null });
      await ctx
        .http()
        .put('/api/stats/me/lessons')
        .set(bearer(user.token))
        .send({
          language: 'spanish',
          unlocked: 7,
          keys: { e: [41.5, 0.97, 60] },
        })
        .expect(200);
      expect((await lessons()).body.data).toEqual({
        language: 'spanish',
        unlocked: 7,
        keys: { e: [41.5, 0.97, 60] },
      });
      for (const bad of [
        { language: 'spanish', unlocked: 0, keys: {} },
        { language: 'spanish', unlocked: 7, keys: { ab: [1, 1, 1] } },
        { language: 'spanish', unlocked: 7, keys: { a: [1, 2, 1] } },
        { language: 'klingon', unlocked: 7, keys: {} },
      ]) {
        await ctx
          .http()
          .put('/api/stats/me/lessons')
          .set(bearer(user.token))
          .send(bad)
          .expect(400);
      }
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

  describe('profile dashboard and history', () => {
    it('summarises practice, keys and races, privately and by @username', async () => {
      const user = await ctx.user();
      const post = (body: Record<string, unknown>) =>
        ctx
          .http()
          .post('/api/result')
          .set(bearer(user.token))
          .send(practiceResult(body))
          .expect(201);
      await post({
        wpm: 50,
        accuracy: 90,
        keyStats: { q: [20, 8, 6000, 12], a: [100, 1, 15000, 99] },
      });
      await post({ wpm: 70, accuracy: 98, kind: 'adaptive' });
      await post({
        wpm: 120,
        accuracy: 99,
        kind: 'drill',
        mode: 'WORDS',
        submode: 30,
      });
      await post({ wpm: 40, accuracy: 95, testLanguage: 'spanish' });

      const me = (
        await ctx
          .http()
          .get('/api/dashboard/me?range=7d&tz=120')
          .set(bearer(user.token))
          .expect(200)
      ).body.data;
      expect(me.kpis).toMatchObject({
        tests: 4,
        avgWpm: 70,
        bestWpm: 70, // drills don't count as bests
        currentStreak: 1,
        activeDays: 1,
      });
      expect(me.trend).toHaveLength(1);
      expect(me.trend[0].tests).toBe(4);
      expect(me.calendar).toHaveLength(1);
      expect(me.hours.reduce((n, h) => n + h.tests, 0)).toBe(4);
      expect(me.breakdowns.byLanguage[0]).toMatchObject({
        language: 'english',
        tests: 3,
      });
      expect(me.breakdowns.byKind.map(k => k.kind).sort()).toEqual([
        'adaptive',
        'drill',
        'free',
      ]);
      expect(me.keys.language).toBe('english');
      expect(me.keys.weakness[0].key).toBe('q');
      expect(me.races).toMatchObject({ entered: 0, wins: 0 });

      // Filters narrow everything but the activity calendar.
      const ranked = (
        await ctx
          .http()
          .get('/api/dashboard/me?kind=ranked&language=english')
          .set(bearer(user.token))
      ).body.data;
      expect(ranked.kpis.tests).toBe(2);
      expect(ranked.calendar[0].tests).toBe(4);

      // History: sort, filter and paginate.
      const history = (
        await ctx
          .http()
          .get('/api/dashboard/me/history?sort=wpm&order=desc&limit=2')
          .set(bearer(user.token))
          .expect(200)
      ).body.data;
      expect(history.total).toBe(4);
      expect(history.items.map(r => r.wpm)).toEqual([120, 70]);
      const page2 = (
        await ctx
          .http()
          .get('/api/dashboard/me/history?sort=wpm&order=desc&limit=2&page=1')
          .set(bearer(user.token))
      ).body.data;
      expect(page2.items.map(r => r.wpm)).toEqual([50, 40]);
      const drills = (
        await ctx
          .http()
          .get('/api/dashboard/me/history?kind=drill')
          .set(bearer(user.token))
      ).body.data;
      expect(drills.items).toEqual([
        expect.objectContaining({ kind: 'drill', submode: 30 }),
      ]);
      await ctx
        .http()
        .get('/api/dashboard/me/history?sort=nope')
        .set(bearer(user.token))
        .expect(400);

      const { username } = (
        await ctx.http().get('/api/user/me').set(bearer(user.token))
      ).body.data;
      // Public profiles only get the shareable parts (no login needed).
      const pub = (
        await ctx
          .http()
          .get(`/api/dashboard/user/@${username}?tz=60`)
          .expect(200)
      ).body.data;
      expect(pub.kpis).toMatchObject({
        tests: 4,
        bestWpm: 70,
        currentStreak: 1,
      });
      expect(pub.bests[0]).toMatchObject({
        wpm: 70,
        mode: 'TIME',
        submode: 30,
      });
      expect(pub.calendar).toHaveLength(1);
      expect(pub.races).toMatchObject({ entered: 0 });
      for (const hidden of ['keys', 'hours', 'breakdowns', 'trend']) {
        expect(pub).not.toHaveProperty(hidden);
      }
      // History is private.
      await ctx
        .http()
        .get(`/api/dashboard/user/${username}/history`)
        .expect(404);
      await ctx.http().get(`/api/dashboard/user/${username}/races`).expect(404);
      await ctx.http().get('/api/dashboard/user/nobody_here_123').expect(404);
      await ctx.http().get('/api/dashboard/me').expect(401);
    });
  });
});
