import { describe, expect, it } from 'vitest';
import { setUpApp } from '../../support/app';
import { StatsService } from '../../../src/stats/stats.service';
import { createUser } from '../../factories/user';
import { saveResult } from '../../factories/result';
import { storeFinishedRace } from '../../factories/race';

/** The landing page's live numbers. */
describe('GET /api/stats/public', () => {
  const app = setUpApp();
  const stats = async () => {
    // The numbers are cached for 10 seconds; each test wants fresh ones.
    (app().get(StatsService) as unknown as { cache?: unknown }).cache =
      undefined;
    return (await app().http().get('/api/stats/public').expect(200)).body.data;
  };

  it('is public and complete on an empty site', async () => {
    const data = await stats();
    expect(data).toEqual({
      racers: 0,
      testsCompleted: 0,
      racesFinished: 0,
      topWpm: 0,
      live: { racing: 0, open: 0, racersOnline: 0 },
      testsToday: 0,
      wordsTyped: 0,
      fastestToday: null,
      avgAccuracyToday: 0,
      recentPbs: [],
      testsPerHour: new Array(24).fill(0),
      languages: expect.any(Number),
      podium: [],
    });
    expect(data.languages).toBeGreaterThanOrEqual(15);
  });

  it('counts typists, tests, finished races and words typed', async () => {
    const a = await createUser(app());
    const b = await createUser(app());
    await saveResult(app(), a, { wpm: 50 });
    await saveResult(app(), b, { wpm: 60 });
    await storeFinishedRace(app(), a, [a, b]);
    const data = await stats();
    expect(data).toMatchObject({
      racers: 2,
      testsCompleted: 2,
      racesFinished: 1,
      testsToday: 2,
    });
    const chars = (await app().prisma.result.findMany()).reduce(
      (n, r) => n + r.charactersTotal,
      0,
    );
    expect(data.wordsTyped).toBe(Math.round(chars / 5));
  });

  it('puts the three fastest public typists on the podium, one entry each', async () => {
    const names = ['First', 'Second', 'Third', 'Fourth'];
    for (const [i, name] of names.entries()) {
      const user = await createUser(app(), { name });
      await saveResult(app(), user, { wpm: 90 - i * 10 });
      await saveResult(app(), user, { wpm: 40 });
    }
    const data = await stats();
    expect(
      data.podium.map((p: { displayName: string; wpm: number }) => [
        p.displayName,
        p.wpm,
      ]),
    ).toEqual([
      ['First', 90],
      ['Second', 80],
      ['Third', 70],
    ]);
    expect(data.topWpm).toBe(90);
  });

  it('keeps unverified, guest and flagged results off the podium and the fastest of the day', async () => {
    await saveResult(app(), await createUser(app(), { verified: false }), {
      wpm: 95,
    });
    await saveResult(app(), await createUser(app()), {
      wpm: 120,
      rhythm: 'robot',
    });
    const honest = await createUser(app(), { name: 'Honest' });
    await saveResult(app(), honest, { wpm: 55 });
    const data = await stats();
    expect(data.podium.map((p: { wpm: number }) => p.wpm)).toEqual([55]);
    expect(data.fastestToday).toMatchObject({ displayName: 'Honest', wpm: 55 });
  });

  it('lists recent personal bests, newest first', async () => {
    const user = await createUser(app(), { name: 'Improver' });
    await saveResult(app(), user, { wpm: 50 });
    await saveResult(app(), user, { wpm: 60 });
    const data = await stats();
    expect(data.recentPbs[0]).toMatchObject({
      displayName: 'Improver',
      wpm: 60,
    });
  });

  it("puts this hour's tests in the last slot of the 24-hour chart", async () => {
    await saveResult(app(), await createUser(app()));
    const hours = (await stats()).testsPerHour;
    expect(hours).toHaveLength(24);
    expect(hours[23]).toBe(1);
  });

  it('averages accuracy over the last day', async () => {
    const user = await createUser(app());
    await saveResult(app(), user, { accuracy: 96 });
    expect((await stats()).avgAccuracyToday).toBe(96);
  });

  it('never exposes emails', async () => {
    const user = await createUser(app(), { email: 'podium@example.test' });
    await saveResult(app(), user, { wpm: 70 });
    expect(JSON.stringify(await stats())).not.toContain('podium@example.test');
  });
});
