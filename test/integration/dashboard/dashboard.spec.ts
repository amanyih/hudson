import { describe, expect, it } from 'vitest';
import { setUpApp } from '../../support/app';
import { createUser, TestUser } from '../../factories/user';
import { saveResult, saveResults } from '../../factories/result';
import { storeFinishedRace } from '../../factories/race';

describe('GET /api/dashboard/me', () => {
  const app = setUpApp();
  const dashboard = async (user: TestUser, query: object = {}) =>
    (
      await app()
        .http()
        .get('/api/dashboard/me')
        .query(query)
        .set(user.auth)
        .expect(200)
    ).body.data;
  const daysAgo = async (id: string, days: number) =>
    app().prisma.result.update({
      where: { id },
      data: { createdAt: new Date(Date.now() - days * 864e5) },
    });

  it('summarises practice in the range', async () => {
    const user = await createUser(app());
    await saveResults(app(), user, [40, 60]);
    const { kpis, range, bucket } = await dashboard(user);
    expect(range).toBe('30d');
    expect(bucket).toBe('day');
    expect(kpis).toMatchObject({
      tests: 2,
      avgWpm: 50,
      bestWpm: 60,
      timeMs: 60_000,
      currentStreak: 1,
      longestStreak: 1,
      activeDays: 1,
      prevTests: 0,
    });
  });

  it('compares with the previous period and the 7/30/all-time averages', async () => {
    const user = await createUser(app());
    const [old] = await saveResults(app(), user, [30]);
    await daysAgo(old.id, 40);
    await saveResults(app(), user, [50]);
    const { kpis } = await dashboard(user);
    expect(kpis).toMatchObject({
      tests: 1,
      prevTests: 1,
      prevAvgWpm: 30,
      avg7: 50,
      avg30: 50,
      avgAll: 40,
      bestAll: 50,
    });
  });

  it.each([
    ['7d', 'day'],
    ['90d', 'day'],
    ['365d', 'week'],
    ['all', 'week'],
  ])('uses %s with %s buckets', async (range, bucket) => {
    const user = await createUser(app());
    expect(await dashboard(user, { range })).toMatchObject({ range, bucket });
  });

  it('only counts the range asked for', async () => {
    const user = await createUser(app());
    const [old] = await saveResults(app(), user, [30]);
    await daysAgo(old.id, 10);
    await saveResult(app(), user, { wpm: 50 });
    expect((await dashboard(user, { range: '7d' })).kpis.tests).toBe(1);
    expect((await dashboard(user, { range: '30d' })).kpis.tests).toBe(2);
  });

  it('filters by language and by kind (ranked = typing test + adaptive)', async () => {
    const user = await createUser(app());
    await saveResult(app(), user, { wpm: 40 });
    await saveResult(app(), user, { wpm: 50, testLanguage: 'german' });
    await saveResult(app(), user, { wpm: 60, kind: 'drill' });
    expect((await dashboard(user, { language: 'german' })).kpis).toMatchObject({
      tests: 1,
      bestWpm: 50,
    });
    // A best only ever counts ranked practice: drills have none.
    expect((await dashboard(user, { kind: 'drill' })).kpis).toMatchObject({
      tests: 1,
      avgWpm: 60,
      bestWpm: null,
    });
    expect((await dashboard(user, { kind: 'ranked' })).kpis.tests).toBe(2);
  });

  it('breaks practice down by language, test, kind and extras', async () => {
    const user = await createUser(app());
    await saveResult(app(), user, { wpm: 40 });
    await saveResult(app(), user, { wpm: 50, punctuation: true });
    await saveResult(app(), user, {
      wpm: 60,
      mode: 'WORDS',
      submode: 25,
      duration: 30_000,
      kind: 'adaptive',
    });
    const { breakdowns } = await dashboard(user);
    expect(breakdowns.byLanguage).toEqual([
      expect.objectContaining({ language: 'english', tests: 3, bestWpm: 60 }),
    ]);
    expect(breakdowns.byTest).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ mode: 'TIME', submode: 30, tests: 2 }),
        expect.objectContaining({ mode: 'WORDS', submode: 25, tests: 1 }),
      ]),
    );
    expect(breakdowns.byKind).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ kind: 'free', tests: 2 }),
        expect.objectContaining({ kind: 'adaptive', tests: 1 }),
      ]),
    );
    expect(breakdowns.byExtras).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          punctuation: true,
          numbers: false,
          tests: 1,
        }),
      ]),
    );
  });

  it('has a trend, a calendar and the hours you type at', async () => {
    const user = await createUser(app());
    await saveResults(app(), user, [40, 50]);
    const data = await dashboard(user);
    expect(data.trend).toEqual([
      expect.objectContaining({ wpm: 45, best: 50, tests: 2 }),
    ]);
    expect(data.calendar).toEqual([
      { day: new Date().toISOString().slice(0, 10), tests: 2, ms: 60_000 },
    ]);
    expect(data.hours).toEqual([
      expect.objectContaining({
        tests: 2,
        dow: expect.any(Number),
        hour: new Date().getUTCHours(),
      }),
    ]);
  });

  it("shifts days and hours to the viewer's time zone", async () => {
    const user = await createUser(app());
    await saveResult(app(), user);
    const utc = (await dashboard(user)).hours[0].hour;
    const plus3 = (await dashboard(user, { tz: 180 })).hours[0].hour;
    expect(plus3).toBe((utc + 3) % 24);
  });

  it('includes key stats and weakness for a language', async () => {
    const user = await createUser(app());
    await saveResult(app(), user, { keyStats: { a: [10, 1, 1000, 9] } });
    await saveResult(app(), user, {
      testLanguage: 'french',
      keyStats: { é: [5, 1, 800, 4] },
    });
    const english = (await dashboard(user)).keys;
    expect(english.language).toBe('english');
    expect(english.languages.sort()).toEqual(['english', 'french']);
    expect(english.rows.map((r: { key: string }) => r.key)).toEqual(['a']);
    expect(english.weakness[0].key).toBe('a');
    expect(
      (await dashboard(user, { keysLanguage: 'french' })).keys.rows.map(
        (r: { key: string }) => r.key,
      ),
    ).toEqual(['é']);
  });

  it('totals races entered, finished, won and podiums', async () => {
    const user = await createUser(app());
    const other = await createUser(app());
    await storeFinishedRace(app(), user, [user, other]);
    await storeFinishedRace(app(), other, [other, user]);
    const { races } = await dashboard(user);
    expect(races).toMatchObject({
      entered: 2,
      finished: 2,
      podiums: 2,
      avgRank: 1.5,
    });
  });

  it('is empty, not broken, for a new account', async () => {
    const data = await dashboard(await createUser(app()));
    expect(data.kpis).toMatchObject({
      tests: 0,
      currentStreak: 0,
      activeDays: 0,
    });
    expect(data.trend).toEqual([]);
    expect(data.races).toMatchObject({ entered: 0, wins: 0 });
  });

  it.each([
    ['an unknown range', { range: '2y' }],
    ['an unknown kind', { kind: 'zen' }],
    ['an unknown language', { language: 'klingon' }],
    ['a time zone beyond 14 hours', { tz: 900 }],
  ])('rejects %s', async (_, query) => {
    const user = await createUser(app());
    await app()
      .http()
      .get('/api/dashboard/me')
      .query(query)
      .set(user.auth)
      .expect(400);
  });

  it('requires signing in', async () => {
    await app().http().get('/api/dashboard/me').expect(401);
  });
});
