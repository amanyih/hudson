import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AdminService } from '../../../src/admin/admin.service';
import { storeFinishedRace } from '../../factories/race';
import { saveResult } from '../../factories/result';
import { createUser, TestUser } from '../../factories/user';
import { setUpApp } from '../../support/app';

const ADMIN = 'insights-admin@example.test';
const SECTIONS = ['overview', 'retention', 'practice', 'races', 'system'];

/** Admin insights: aggregates only, small groups hidden. */
describe('Admin insights', () => {
  const app = setUpApp();
  const previous = process.env.ADMIN_EMAILS;
  let admin: TestUser;
  beforeEach(async () => {
    process.env.ADMIN_EMAILS = ADMIN;
    app().get(AdminService).clearCache();
    admin = await createUser(app(), { email: ADMIN, name: 'Admin' });
  });
  afterEach(() => {
    process.env.ADMIN_EMAILS = previous;
  });
  const read = async (section: string) =>
    (
      await app()
        .http()
        .get(`/api/admin/${section}`)
        .set(admin.auth)
        .expect(200)
    ).body.data;
  /** n signed-up people, each with one practice test. */
  const typists = async (n: number, wpm = 60) => {
    const people: TestUser[] = [];
    for (let i = 0; i < n; i++) {
      const u = await createUser(app());
      await saveResult(app(), u, { wpm });
      people.push(u);
    }
    return people;
  };

  describe('who can see it', () => {
    it('tells anyone signed in whether they are an admin', async () => {
      const someone = await createUser(app());
      const ask = (u: TestUser) =>
        app().http().get('/api/admin/access').set(u.auth).expect(200);
      expect((await ask(admin)).body.data).toEqual({ admin: true });
      expect((await ask(someone)).body.data).toEqual({ admin: false });
      await app().http().get('/api/admin/access').expect(401);
    });

    it.each(SECTIONS)('%s is for verified admins only', async section => {
      const someone = await createUser(app());
      const unverified = await createUser(app(), {
        email: ADMIN.toUpperCase(),
        verified: false,
      });
      for (const u of [someone, unverified]) {
        await app().http().get(`/api/admin/${section}`).set(u.auth).expect(403);
      }
      await app().http().get(`/api/admin/${section}`).expect(401);
    });
  });

  it.each(SECTIONS)(
    '%s never contains a name, username, email or id',
    async section => {
      const people = await typists(6);
      await storeFinishedRace(app(), people[0], people.slice(0, 3));
      const body = JSON.stringify(await read(section));
      for (const u of [...people, admin]) {
        expect(body).not.toContain(u.email);
        expect(body).not.toContain(u.username);
        expect(body).not.toContain(u.id);
      }
    },
  );

  describe('overview', () => {
    it('counts people, today’s activity and a 31-day series', async () => {
      await typists(5);
      await createUser(app(), { guest: true });
      const data = await read('overview');
      expect(data.people).toMatchObject({
        accounts: 6,
        guests: 1,
        verifiedShare: 1,
        newThisWeek: 6,
        newLastWeek: 0,
      });
      expect(data.days).toHaveLength(31);
      expect(data.days.at(-1)).toMatchObject({
        active: 5,
        activeAccounts: 5,
        tests: 5,
        signups: 6,
      });
      // Today isn't a whole day yet, so it isn't in the week or averages.
      expect(data.week.tests).toBe(0);
      expect(data.active).toMatchObject({
        yesterday: 0,
        weekly: 5,
        monthly: 5,
      });
    });

    it('counts a test from yesterday in the week and the daily average', async () => {
      const [u] = await typists(1);
      await app().prisma.result.updateMany({
        where: { userId: u.id },
        data: { createdAt: new Date(Date.now() - 86_400_000) },
      });
      const data = await read('overview');
      expect(data.week.tests).toBe(1);
      expect(data.active.yesterday).toBe(1);
      expect(data.active.dailyAverage).toBe(0); // 1 / 30, rounded
      // Under five people a month: no stickiness to speak of.
      expect(data.active.stickiness).toBeNull();
    });

    it('is cached for a minute', async () => {
      await typists(1);
      const first = await read('overview');
      await typists(1);
      expect((await read('overview')).people.accounts).toBe(
        first.people.accounts,
      );
    });
  });

  describe('retention', () => {
    it('hides a signup week under five people, shows one of five or more', async () => {
      const data = await read('retention');
      expect(data.minGroup).toBe(5);
      expect(data.cohorts).toHaveLength(8);
      // Only the admin signed up this week: hidden.
      expect(data.cohorts.at(-1)).toEqual({
        week: expect.any(String),
        size: null,
        returned: [],
      });

      await typists(5);
      app().get(AdminService).clearCache();
      const later = await read('retention');
      expect(later.cohorts.at(-1).size).toBe(6);
    });

    it('shows how many weeks later a cohort came back', async () => {
      const people = await typists(5);
      const threeWeeksAgo = new Date(Date.now() - 21 * 86_400_000);
      for (const u of people) {
        await app().prisma.user.update({
          where: { id: u.id },
          data: { createdAt: threeWeeksAgo },
        });
      }
      // Two of five typed again this week (their tests are from today).
      await app().prisma.result.updateMany({
        where: { userId: { in: people.slice(2).map(u => u.id) } },
        data: { createdAt: threeWeeksAgo },
      });
      const data = await read('retention');
      const cohort = data.cohorts.find(
        (c: { size: number | null }) => c.size === 5,
      );
      expect(cohort.returned.at(-1)).toBeCloseTo(0.4);
    });

    it('buckets how often accounts show up, hiding small buckets', async () => {
      await typists(5);
      const data = await read('retention');
      expect(data.regularity).toEqual([
        { days: '1', people: 5 },
        { days: '2-4', people: 0 },
        { days: '5-14', people: 0 },
        { days: '15+', people: 0 },
      ]);
    });

    it('shows how many turned each notification group off, as a share', async () => {
      const people = await typists(4);
      await app().prisma.user.update({
        where: { id: people[0].id },
        data: { mutedNotifications: ['reminders'] },
      });
      const data = await read('retention');
      expect(data.mutedGroups).toContainEqual({
        group: 'reminders',
        share: 0.2,
      });
    });

    it('streak reminders: how many played the day they were reminded', async () => {
      const people = await typists(5);
      for (const [i, u] of people.entries()) {
        await app().prisma.notification.create({
          data: {
            userId: u.id,
            kind: 'daily_reminder',
            type: 'ALERT',
            title: 'Your streak ends tonight',
            description: '',
          },
        });
        if (i < 3) {
          await app().prisma.dailyPlay.create({
            data: { userId: u.id, date: new Date().toISOString().slice(0, 10) },
          });
        }
      }
      const data = await read('retention');
      expect(data.reminders).toEqual({ sent: 5, playedSameDay: 0.6 });
    });
  });

  describe('practice', () => {
    it('summarises the last 30 days of tests', async () => {
      await typists(5, 72);
      await typists(1, 30);
      const data = await read('practice');
      expect(data).toMatchObject({
        tests: 6,
        people: 6,
        medianWpm: 72,
        flaggedShare: 0,
        punctuationShare: expect.any(Number),
      });
      expect(data.speed[3]).toEqual({ from: 60, to: 80, tests: 5 });
      expect(data.speed[1]).toEqual({ from: 20, to: 40, tests: 1 });
      expect(data.languages).toEqual([{ label: 'english', share: 1 }]);
    });

    it('leaves out a mix used by fewer than five people', async () => {
      await typists(5);
      const [odd] = await typists(1);
      await saveResult(app(), odd, { testLanguage: 'spanish' });
      const data = await read('practice');
      expect(data.languages.map((l: { label: string }) => l.label)).toEqual([
        'english',
      ]);
    });
  });

  describe('races', () => {
    it('summarises races and how full they were', async () => {
      const people = await typists(6);
      await storeFinishedRace(app(), people[0], people.slice(0, 3));
      await storeFinishedRace(app(), people[3], people.slice(3, 5));
      const data = await read('races');
      expect(data).toMatchObject({
        created: 2,
        finishedShare: null, // fewer than five races
        averageRacers: 2.5,
        finishedRacersShare: 1,
      });
      expect(data.days).toHaveLength(31);
      expect(data.days.at(-1)).toMatchObject({ custom: 2, quick: 0 });
    });

    it('rating spread counts placed racers, hiding small buckets', async () => {
      const people = await typists(5);
      await app().prisma.user.updateMany({
        where: { id: { in: people.map(p => p.id) } },
        data: { ratedRaces: 6, raceRating: 1050 },
      });
      const data = await read('races');
      const band = data.ratings.find((r: { from: number }) => r.from === 1000);
      expect(band).toEqual({ from: 1000, to: 1200, people: 5 });
      const lone = data.ratings.find((r: { from: number }) => r.from === 1200);
      expect(lone.people).toBe(0);
    });
  });

  describe('system', () => {
    it('reports storage, schedules, notifications and the extension', async () => {
      const data = await read('system');
      expect(data.database.bytes).toBeGreaterThan(0);
      expect(data.database.tables.length).toBeGreaterThan(3);
      expect(data.schedule).toEqual({
        streakReminderHour: expect.any(Number),
        grandPrix: expect.stringMatching(/^\d\d:00$/),
        keyStatHalfLifeDays: 14,
      });
      expect(data.feedback).toEqual({ open: 0, thisWeek: 0 });
      expect(data.server.node).toMatch(/^v\d+/);
      expect(data.notifications).toContainEqual({
        kind: expect.any(String),
        sent: expect.any(Number),
        readShare: null,
      });
    });

    it('counts new feedback as open, triaged as not', async () => {
      for (const status of ['new', 'new', 'seen', 'done']) {
        await app().prisma.feedback.create({
          data: { kind: 'bug', message: 'Something broke here', status },
        });
      }
      expect((await read('system')).feedback).toEqual({ open: 2, thisWeek: 4 });
    });
  });
});
