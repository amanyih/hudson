import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { setUpApp } from '../../support/app';
import { createUser, TestUser } from '../../factories/user';

const ADMIN = 'growth-admin@example.test';

describe('Growth', () => {
  const app = setUpApp();
  const previous = process.env.ADMIN_EMAILS;
  beforeEach(() => {
    process.env.ADMIN_EMAILS = ADMIN;
  });
  afterEach(() => {
    process.env.ADMIN_EMAILS = previous;
  });

  describe('POST /api/growth/share', () => {
    const share = (body: object, user?: TestUser) => {
      const req = app().http().post('/api/growth/share');
      return (user ? req.set(user.auth) : req).send(body);
    };

    it('records a share, with or without an account', async () => {
      const user = await createUser(app());
      await share({ target: 'test', method: 'link' }).expect(204);
      await share({ target: 'race', method: 'image' }, user).expect(204);
      await expect
        .poll(() =>
          app().prisma.growthEvent.count({ where: { kind: 'share' } }),
        )
        .toBe(2);
      const mine = await app().prisma.growthEvent.findFirstOrThrow({
        where: { userId: user.id },
      });
      expect(mine.meta).toEqual({ target: 'race', method: 'image' });
    });

    it.each([
      ['an unknown target', { target: 'profile', method: 'link' }],
      ['an unknown method', { target: 'test', method: 'fax' }],
      [
        'a race id that is not a UUID',
        { target: 'race', method: 'link', raceId: 'abc' },
      ],
    ])('rejects %s', async (_, body) => {
      await share(body).expect(400);
    });
  });

  describe('GET /api/growth/weekly', () => {
    const weekly = (user: TestUser, query: object = {}) =>
      app().http().get('/api/growth/weekly').query(query).set(user.auth);

    it('gives eight weeks of numbers by default, oldest first, ending this week', async () => {
      const admin = await createUser(app(), { email: ADMIN });
      const weeks = (await weekly(admin).expect(200)).body.data;
      expect(weeks).toHaveLength(8);
      const dates = weeks.map((w: { week: string }) => w.week);
      expect(dates).toEqual([...dates].sort());
      expect(new Date(`${dates[7]}T00:00:00Z`).getUTCDay()).toBe(1); // a Monday
      expect(weeks[0]).toEqual({
        week: dates[0],
        racesCreated: 0,
        linkArrivals: 0,
        arrivalsPerRace: 0,
        rematches: 0,
        challenges: 0,
        shares: 0,
        guestsSignedUp: 0,
      });
    });

    it("counts this week's events and arrivals per race", async () => {
      const admin = await createUser(app(), { email: ADMIN });
      await app().prisma.growthEvent.createMany({
        data: [
          { kind: 'race_created' },
          { kind: 'race_created' },
          { kind: 'link_arrival' },
          { kind: 'link_arrival' },
          { kind: 'link_arrival' },
          { kind: 'rematch' },
          { kind: 'challenge' },
          { kind: 'share' },
          { kind: 'guest_claimed' },
        ],
      });
      const weeks = (await weekly(admin, { weeks: 2 }).expect(200)).body.data;
      expect(weeks).toHaveLength(2);
      expect(weeks[1]).toMatchObject({
        racesCreated: 2,
        linkArrivals: 3,
        arrivalsPerRace: 1.5,
        rematches: 1,
        challenges: 1,
        shares: 1,
        guestsSignedUp: 1,
      });
    });

    it('rejects a range outside 1-52 weeks', async () => {
      const admin = await createUser(app(), { email: ADMIN });
      await weekly(admin, { weeks: 0 }).expect(400);
      await weekly(admin, { weeks: 53 }).expect(400);
    });

    it('is for verified admins only', async () => {
      await weekly(await createUser(app())).expect(403);
      await weekly(
        await createUser(app(), { email: ADMIN, verified: false }),
      ).expect(403);
      await app().http().get('/api/growth/weekly').expect(401);
    });
  });
});
