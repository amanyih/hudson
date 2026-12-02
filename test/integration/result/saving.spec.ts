import { randomUUID } from 'node:crypto';
import { afterEach, describe, expect, it } from 'vitest';
import { setUpApp } from '../../support/app';
import { createUser, earnedBadges, xpOf } from '../../factories/user';
import { practiceResult } from '../../fixtures/practice-result';

describe('POST /api/result (saving a practice result)', () => {
  const app = setUpApp();
  const post = (user: { auth: object }, body: object) =>
    app()
      .http()
      .post('/api/result')
      .set(user.auth as never)
      .send(body);

  describe('a valid result', () => {
    it('is stored with everything the client measured', async () => {
      const user = await createUser(app());
      const body = practiceResult({ wpm: 64, consistency: 81, burst: 90 });
      const saved = (await post(user, body).expect(201)).body.data;
      expect(saved).toMatchObject({
        id: expect.any(String),
        userId: user.id,
        wpm: 64,
        rawWpm: body.rawWpm,
        accuracy: body.accuracy,
        mode: 'TIME',
        submode: 30,
        testLanguage: 'english',
        kind: 'free',
        consistency: 81,
        burst: 90,
        flagged: false,
        flagReason: null,
        shared: false,
      });
      expect(saved.charStats).toEqual(body.charStats);
      expect(saved.wpmSeries).toEqual(body.wpmSeries);
      expect(saved.keySpacing).toHaveLength(body.keySpacing.length);
    });

    it.each([
      ['TIME', 15],
      ['TIME', 120],
      ['WORDS', 25],
      ['WORDS', 100],
    ])('accepts a %s test of %i', async (mode, submode) => {
      const user = await createUser(app());
      await post(user, practiceResult({ mode, submode })).expect(201);
    });

    it('accepts custom lengths, up to an hour', async () => {
      const user = await createUser(app());
      await post(user, practiceResult({ mode: 'TIME', submode: 45 })).expect(
        201,
      );
      await post(
        user,
        practiceResult({ mode: 'TIME', submode: 3600, wpm: 50 }),
      ).expect(201);
      await post(
        user,
        practiceResult({ mode: 'WORDS', submode: 75, duration: 60_000 }),
      ).expect(201);
    });

    it.each(['free', 'adaptive', 'drill', 'lesson', 'text'])(
      'accepts a %s test',
      async kind => {
        const user = await createUser(app());
        const saved = (await post(user, practiceResult({ kind })).expect(201))
          .body.data;
        expect(saved.kind).toBe(kind);
      },
    );

    it('defaults the kind to a plain typing test', async () => {
      const user = await createUser(app());
      const body = practiceResult();
      delete (body as Record<string, unknown>).kind;
      expect((await post(user, body).expect(201)).body.data.kind).toBe('free');
    });

    it('accepts every supported language', async () => {
      const user = await createUser(app());
      for (const testLanguage of [
        'spanish',
        'amharic',
        'arabic',
        'vietnamese',
      ]) {
        await post(user, practiceResult({ testLanguage })).expect(201);
      }
    });
  });

  describe('validation', () => {
    it.each([
      ['a missing wpm', { wpm: undefined }],
      ['a negative wpm', { wpm: -1 }],
      ['wpm over 350', { wpm: 351 }],
      ['raw wpm over 400', { rawWpm: 401 }],
      ['accuracy over 100', { accuracy: 101 }],
      ['an unknown mode', { mode: 'ZEN' }],
      ['an unknown language', { testLanguage: 'klingon' }],
      ['an unknown kind', { kind: 'speedrun' }],
      ['a zero duration', { duration: 0 }],
      ['a duration over 61 minutes', { duration: 61 * 60 * 1000 + 1 }],
      ['a non-numeric key gap', { keySpacing: ['fast'] }],
      ['missing character counts', { charStats: undefined }],
      [
        'negative character counts',
        {
          charStats: { correct: -1, incorrect: 0, corrected: 0, keystrokes: 0 },
        },
      ],
      ['an attempt id that is not a UUID', { attemptId: 'retry-1' }],
      ['consistency over 100', { consistency: 101 }],
    ])('rejects %s', async (_, override) => {
      const user = await createUser(app());
      await post(user, { ...practiceResult(), ...override }).expect(400);
    });

    it('rejects a length that does not match the mode', async () => {
      const user = await createUser(app());
      await post(user, practiceResult({ mode: 'TIME', submode: 3601 })).expect(
        400,
      );
      await post(user, practiceResult({ mode: 'WORDS', submode: 1001 })).expect(
        400,
      );
      await post(user, practiceResult({ mode: 'TIME', submode: 0 })).expect(
        400,
      );
    });

    it.each([
      ['a key with too many characters', { keyStats: { ab: [1, 0, 100, 1] } }],
      ['counts that are not four numbers', { keyStats: { a: [1, 0, 100] } }],
      ['more misses than attempts', { keyStats: { a: [1, 2, 100, 1] } }],
      ['negative counts', { keyStats: { a: [-1, 0, 0, 0] } }],
      [
        'a letter pair of three letters',
        { bigramStats: { abc: [1, 0, 1, 1] } },
      ],
    ])('rejects key stats with %s', async (_, override) => {
      const user = await createUser(app());
      await post(user, { ...practiceResult(), ...override }).expect(400);
    });

    it('rejects fields it does not know (e.g. trying to set the owner)', async () => {
      const user = await createUser(app());
      await post(user, { ...practiceResult(), userId: randomUUID() }).expect(
        400,
      );
      await post(user, { ...practiceResult(), flagged: false }).expect(400);
    });

    it('stores nothing when a result is rejected', async () => {
      const user = await createUser(app());
      await post(user, { ...practiceResult(), wpm: -5 }).expect(400);
      expect(await app().prisma.result.count()).toBe(0);
    });

    it('requires signing in', async () => {
      await app().http().post('/api/result').send(practiceResult()).expect(401);
    });
  });

  describe('plausibility', () => {
    it.each([
      ['a speed the typed characters cannot reach', { wpm: 140 }],
      ['an accuracy the counts contradict', { accuracy: 100 }],
      ['too few key gaps for the characters typed', { keySpacing: [100, 100] }],
    ])('rejects %s as implausible', async (_, forged) => {
      const user = await createUser(app());
      const res = await post(user, {
        ...practiceResult({ wpm: 60 }),
        ...forged,
      }).expect(400);
      expect(res.body.message).toMatch(/implausible/);
      expect(await app().prisma.result.count()).toBe(0);
    });

    it('keeps a machine-like result for its owner, flagged and unranked', async () => {
      const user = await createUser(app());
      const saved = (
        await post(user, practiceResult({ wpm: 120, rhythm: 'robot' })).expect(
          201,
        )
      ).body.data;
      expect(saved).toMatchObject({
        flagged: true,
        flagReason: 'mechanical rhythm',
      });
      const bests = (
        await app().http().get('/api/result/me/bests').set(user.auth)
      ).body.data;
      expect(bests).toEqual([]);
    });
  });

  describe('retrying the same attempt', () => {
    it('saves an attempt once, returning the first save on a retry', async () => {
      const user = await createUser(app());
      const body = practiceResult({ attemptId: randomUUID() });
      const first = (await post(user, body).expect(201)).body.data;
      const again = (await post(user, body).expect(201)).body.data;
      expect(again.id).toBe(first.id);
      expect(again.newBadges).toEqual([]);
      expect(await app().prisma.result.count()).toBe(1);
    });

    it("refuses someone else's attempt id", async () => {
      const owner = await createUser(app());
      const other = await createUser(app());
      const attemptId = randomUUID();
      await post(owner, practiceResult({ attemptId })).expect(201);
      await post(other, practiceResult({ attemptId })).expect(403);
    });
  });

  describe('guests', () => {
    it('cannot save a result to keep', async () => {
      const guest = await createUser(app(), { guest: true, verified: false });
      const res = await post(guest, practiceResult()).expect(403);
      expect(res.body.message).toMatch(/create an account/i);
    });

    it('can save a result to share it, without badges or stats', async () => {
      const guest = await createUser(app(), { guest: true, verified: false });
      const saved = (
        await post(guest, practiceResult({ shared: true })).expect(201)
      ).body.data;
      expect(saved.shared).toBe(true);
      expect(saved.newBadges).toEqual([]);
      expect(await earnedBadges(app(), guest)).toEqual([]);
      expect(
        await app().prisma.userKeyStat.count({ where: { userId: guest.id } }),
      ).toBe(0);
    });
  });

  describe('what saving earns', () => {
    it('counts the test, sets the personal best and adds time typed', async () => {
      const user = await createUser(app());
      await post(user, practiceResult({ wpm: 50 })).expect(201);
      const data = await app().prisma.userData.findUniqueOrThrow({
        where: { userId: user.id },
      });
      expect(data).toMatchObject({
        completedTests: 1,
        personalBest: 50,
        timeSpent: 30_000,
      });
    });

    it('returns and awards the badges it unlocks, with their XP', async () => {
      const user = await createUser(app(), { verified: false });
      const saved = (await post(user, practiceResult({ wpm: 55 })).expect(201))
        .body.data;
      const keys = saved.newBadges.map((b: { key: string }) => b.key).sort();
      // First test, three speed badges and 95% accuracy (the fixture types 96%).
      expect(keys).toEqual(
        [
          'practice_1_test',
          'practice_30_wpm',
          'practice_40_wpm',
          'practice_50_wpm',
          'practice_95_accuracy',
        ].sort(),
      );
      expect(await earnedBadges(app(), user)).toEqual(keys);
      // Badges 25 + 25 + 50 + 100 + 100, plus 10 for the test itself.
      expect(await xpOf(app(), user)).toBe(310);
    });

    it('never awards the same badge twice', async () => {
      const user = await createUser(app());
      await post(user, practiceResult({ wpm: 45 })).expect(201);
      const second = (await post(user, practiceResult({ wpm: 45 })).expect(201))
        .body.data;
      expect(second.newBadges).toEqual([]);
    });

    it('notifies the user about each badge unlocked', async () => {
      const user = await createUser(app(), { verified: false });
      await post(user, practiceResult({ wpm: 35 })).expect(201);
      const notes = await app().prisma.notification.findMany({
        where: { userId: user.id },
      });
      expect(notes.map(n => n.title).sort()).toEqual(
        [
          'Badge unlocked: Accuracy Master',
          'Badge unlocked: First Lap',
          'Badge unlocked: Rolling',
        ].sort(),
      );
      expect(
        notes.every(
          n => n.kind.startsWith('badge_') && n.targetUrl === '/profile',
        ),
      ).toBe(true);
    });

    it('records per-key and letter-pair stats for adaptive practice', async () => {
      const user = await createUser(app());
      await post(
        user,
        practiceResult({
          keyStats: { a: [10, 1, 1500, 9] },
          bigramStats: { th: [5, 0, 600, 5] },
        }),
      ).expect(201);
      const keys = await app().prisma.userKeyStat.findMany({
        where: { userId: user.id },
      });
      expect(keys).toEqual([
        expect.objectContaining({
          key: 'a',
          attempts: 10,
          misses: 1,
          language: 'english',
        }),
      ]);
      expect(
        await app().prisma.userBigramStat.count({
          where: { userId: user.id, bigram: 'th' },
        }),
      ).toBe(1);
    });
  });

  describe('rate limit', () => {
    const previous = process.env.RESULT_RATE_LIMIT_PER_MINUTE;
    afterEach(() => {
      if (previous === undefined)
        delete process.env.RESULT_RATE_LIMIT_PER_MINUTE;
      else process.env.RESULT_RATE_LIMIT_PER_MINUTE = previous;
    });

    it('limits how many results one user saves a minute, per user', async () => {
      process.env.RESULT_RATE_LIMIT_PER_MINUTE = '3';
      const user = await createUser(app());
      const other = await createUser(app());
      for (let i = 0; i < 3; i++)
        await post(user, practiceResult()).expect(201);
      await post(user, practiceResult()).expect(429);
      // Someone else (e.g. on the same network) is unaffected.
      await post(other, practiceResult()).expect(201);
    });
  });
});
