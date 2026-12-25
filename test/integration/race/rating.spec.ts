import { describe, expect, it } from 'vitest';
import { Socket } from 'socket.io-client';
import { makeFriends } from '../../factories/friend';
import { notificationsOf } from '../../factories/notification';
import {
  createLobby,
  createRace,
  joinRace,
  RaceState,
  startRace,
} from '../../factories/race';
import { createUser, TestUser } from '../../factories/user';
import { setUpApp } from '../../support/app';
import { emit, waitFor } from '../../support/socket';

describe('Race rating', () => {
  const app = setUpApp();

  const rate = (user: TestUser, raceRating: number, ratedRaces: number) =>
    app().prisma.user.update({
      where: { id: user.id },
      data: { raceRating, ratedRaces, peakRating: raceRating },
    });
  const ratingOf = (user: TestUser) =>
    app().prisma.user.findUniqueOrThrow({
      where: { id: user.id },
      select: { raceRating: true, ratedRaces: true, peakRating: true },
    });

  /** Runs a started race: `order` finish in that order, the rest drop out. */
  async function runRace(
    sockets: Socket[],
    raceId: string,
    finishers: Socket[],
    leavers: Socket[] = [],
  ) {
    const running = await startRace(sockets[0], sockets[1], raceId);
    const finished = waitFor<RaceState>(
      finishers[0],
      'race:state',
      s => s.status === 'FINISHED',
    );
    for (const s of leavers) s.disconnect();
    await new Promise(r => setTimeout(r, 300));
    for (const s of finishers) {
      const ack = await emit(s, 'race:finish', {
        raceId,
        typedText: running.text,
      });
      expect(ack.ok).toBe(true);
      await new Promise(r => setTimeout(r, 150));
    }
    return finished;
  }

  describe('after a race', () => {
    it('moves both racers: the winner up, the other down', async () => {
      const { host, guest, race, hostSocket, guestSocket } =
        await createLobby(app());
      await rate(host, 1000, 20);
      await rate(guest, 1000, 20);

      const final = await runRace([hostSocket, guestSocket], race.id, [
        hostSocket,
        guestSocket,
      ]);

      expect(await ratingOf(host)).toEqual({
        raceRating: 1016,
        ratedRaces: 21,
        peakRating: 1016,
      });
      expect(await ratingOf(guest)).toMatchObject({
        raceRating: 984,
        ratedRaces: 21,
        peakRating: 1000,
      });
      const byId = new Map(final.results.map(r => [r.userId, r]));
      expect(byId.get(host.id)).toMatchObject({
        rating: 1016,
        ratingChange: 16,
      });
      expect(byId.get(guest.id)).toMatchObject({
        rating: 984,
        ratingChange: -16,
      });
      const [note] = (await notificationsOf(app(), host)).filter(n =>
        n.kind.startsWith('race_'),
      );
      expect(note.description).toContain('Rating 1016 (+16).');
    });

    it('the fifth race places you on the board, and says so', async () => {
      const { host, guest, race, hostSocket, guestSocket } =
        await createLobby(app());
      await rate(host, 1040, 4);
      await rate(guest, 1000, 20);
      const final = await runRace([hostSocket, guestSocket], race.id, [
        hostSocket,
        guestSocket,
      ]);
      const mine = final.results.find(r => r.userId === host.id)!;
      expect(mine).toMatchObject({ ratedRaces: 5, newPeak: false });
      const moments = (await notificationsOf(app(), host)).filter(n =>
        n.kind.startsWith('rating_'),
      );
      expect(moments).toEqual([
        expect.objectContaining({
          kind: 'rating_placed',
          title: `You're rated: ${mine.rating}`,
          targetUrl: '/leaderboard?board=races',
        }),
      ]);
      // Placed racers who lose get no rating news.
      expect(
        (await notificationsOf(app(), guest)).filter(n =>
          n.kind.startsWith('rating_'),
        ),
      ).toEqual([]);
    });

    it('a new best rating (once placed) is news; a provisional one is not', async () => {
      const { host, guest, race, hostSocket, guestSocket } =
        await createLobby(app());
      await rate(host, 1200, 12);
      await rate(guest, 1000, 2);
      const final = await runRace([hostSocket, guestSocket], race.id, [
        hostSocket,
        guestSocket,
      ]);
      const byId = new Map<string, { rating: number }>(
        final.results.map(r => [r.userId, r]),
      );
      expect(byId.get(host.id)).toMatchObject({
        ratedRaces: 13,
        newPeak: true,
      });
      expect(byId.get(guest.id)).toMatchObject({
        ratedRaces: 3,
        newPeak: false,
      });
      const [peak] = (await notificationsOf(app(), host)).filter(
        n => n.kind === 'rating_peak',
      );
      expect(peak.title).toBe(`New best rating: ${byId.get(host.id)!.rating}`);
      expect(peak.description).toBe(
        'Up from 1200. See where you stand on the board.',
      );
    });

    it('rating news can be muted with race results', async () => {
      const { NOTIFICATION_GROUPS } =
        await import('../../../src/notification/notification-groups');
      expect(NOTIFICATION_GROUPS.race_results).toEqual(
        expect.arrayContaining(['rating_placed', 'rating_peak']),
      );
    });

    it('beating a much stronger racer earns far more than the usual', async () => {
      const { host, guest, race, hostSocket, guestSocket } =
        await createLobby(app());
      await rate(host, 1000, 20);
      await rate(guest, 1400, 20);
      await runRace([hostSocket, guestSocket], race.id, [
        hostSocket,
        guestSocket,
      ]);
      expect((await ratingOf(host)).raceRating).toBe(1029);
      expect((await ratingOf(guest)).raceRating).toBe(1371);
    });

    it('a racer who leaves ranks last and loses rating', async () => {
      const { host, guest, race, hostSocket, guestSocket } =
        await createLobby(app());
      await runRace(
        [hostSocket, guestSocket],
        race.id,
        [hostSocket],
        [guestSocket],
      );
      // New racers (provisional) move by 24.
      expect((await ratingOf(host)).raceRating).toBe(1024);
      expect((await ratingOf(guest)).raceRating).toBe(976);
    });

    it('guests are never rated, and a race needs two rated racers', async () => {
      const host = await createUser(app());
      const guest = await createUser(app(), { guest: true });
      const race = await createRace(app(), host);
      const hostSocket = await joinRace(app(), host, race.id);
      const guestSocket = await joinRace(app(), guest, race.id);

      const final = await runRace([hostSocket, guestSocket], race.id, [
        hostSocket,
        guestSocket,
      ]);

      expect(await ratingOf(host)).toMatchObject({
        raceRating: 1000,
        ratedRaces: 0,
      });
      expect(final.results.every(r => r.ratingChange === null)).toBe(true);
      const stored = await app().prisma.raceResult.findMany({
        where: { raceId: race.id },
      });
      expect(stored.every(r => r.ratingBefore === null)).toBe(true);
    });

    it('shows each racer their rating in the lobby (none for guests)', async () => {
      const host = await createUser(app());
      await rate(host, 1234, 3);
      const guest = await createUser(app(), { guest: true });
      const race = await createRace(app(), host);
      await joinRace(app(), host, race.id);
      const socket = await joinRace(app(), guest, race.id);
      const state = (await emit<RaceState>(socket, 'race:watch', {
        raceId: race.id,
      })) as { ok: true; data: RaceState };
      const seat = (id: string) =>
        state.data.participants.find((p: { id: string }) => p.id === id);
      expect(seat(host.id)).toMatchObject({ rating: 1234, provisional: true });
      expect(seat(guest.id)).toMatchObject({ rating: null });
    });
  });

  describe('GET /api/ratings', () => {
    const board = async (user?: TestUser, query: object = {}) => {
      const req = app().http().get('/api/ratings').query(query);
      return (await (user ? req.set(user.auth) : req).expect(200)).body.data;
    };

    it('ranks placed, verified racers by rating', async () => {
      const top = await createUser(app(), { name: 'Top' });
      const mid = await createUser(app(), { name: 'Mid' });
      const unplaced = await createUser(app(), { name: 'Unplaced' });
      const unverified = await createUser(app(), { verified: false });
      await rate(top, 1300, 40);
      await rate(mid, 1100, 5);
      await rate(unplaced, 1500, 4);
      await rate(unverified, 1600, 30);

      const data = await board();
      expect(data.racers).toBe(2);
      expect(data.placementRaces).toBe(5);
      expect(data.me).toBeNull();
      expect(
        data.entries.map((e: { displayName: string; rank: number }) => [
          e.rank,
          e.displayName,
        ]),
      ).toEqual([
        [1, 'Top'],
        [2, 'Mid'],
      ]);
      expect(data.entries[0]).toMatchObject({
        userId: top.id,
        rating: 1300,
        peak: 1300,
        races: 40,
        wins: 0,
      });
    });

    it('tells you your rank, or how many races until you place', async () => {
      const leader = await createUser(app());
      const me = await createUser(app());
      await rate(leader, 1400, 12);
      await rate(me, 1050, 2);

      expect((await board(me)).me).toEqual({
        rating: 1050,
        peak: 1050,
        races: 2,
        provisional: true,
        placed: false,
        racesToPlace: 3,
        rank: null,
      });

      await rate(me, 1050, 11);
      expect((await board(me)).me).toMatchObject({
        placed: true,
        provisional: false,
        racesToPlace: 0,
        rank: 2,
      });
    });

    it('can show just you and your friends', async () => {
      const me = await createUser(app(), { name: 'Me' });
      const friend = await createUser(app(), { name: 'Friend' });
      const stranger = await createUser(app(), { name: 'Stranger' });
      for (const u of [me, friend, stranger]) await rate(u, 1100, 10);
      await rate(stranger, 1500, 10);
      await makeFriends(app(), me, friend);

      const names = (await board(me, { scope: 'friends' })).entries.map(
        (e: { displayName: string }) => e.displayName,
      );
      expect(names.sort()).toEqual(['Friend', 'Me']);
    });

    it('rejects an unknown scope or limit', async () => {
      await app().http().get('/api/ratings?scope=world').expect(400);
      await app().http().get('/api/ratings?limit=500').expect(400);
    });
  });

  describe('on the profile', () => {
    it('shows your rating and each race’s change', async () => {
      const { host, race, hostSocket, guestSocket } = await createLobby(app());
      await runRace([hostSocket, guestSocket], race.id, [
        hostSocket,
        guestSocket,
      ]);

      const dash = (
        await app().http().get('/api/dashboard/me').set(host.auth).expect(200)
      ).body.data;
      expect(dash.races.rating).toMatchObject({
        rating: 1024,
        races: 1,
        racesToPlace: 4,
      });
      const history = (
        await app()
          .http()
          .get('/api/dashboard/me/races')
          .set(host.auth)
          .expect(200)
      ).body.data;
      expect(history.items[0].ratingChange).toBe(24);
    });
  });

  describe('quick race matchmaking', () => {
    async function quickLobby(racers: TestUser[]) {
      return app().prisma.race.create({
        data: {
          name: 'Open grid',
          subMode: 50,
          language: 'english',
          text: 'a b c',
          startTime: new Date(),
          quick: true,
          isPublic: true,
          quickStartAt: new Date(Date.now() + 60_000),
          participants: racers.map(r => r.id),
          userId: racers[0].id,
        },
      });
    }
    const quick = async (user: TestUser) =>
      (
        await app()
          .http()
          .post('/api/race/quick')
          .set(user.auth)
          .send({})
          .expect(201)
      ).body.data.id as string;

    it('prefers a grid near your rating over a fuller one far away', async () => {
      const [a, b, c, d] = await Promise.all(
        [1, 2, 3, 4].map(() => createUser(app())),
      );
      await rate(a, 1800, 30);
      await rate(b, 1800, 30);
      await rate(c, 1800, 30);
      await rate(d, 1050, 30);
      const strong = await quickLobby([a, b, c]);
      const near = await quickLobby([d]);

      const me = await createUser(app());
      await rate(me, 1000, 30);
      expect(await quick(me)).toBe(near.id);
      void strong;
    });

    it('with nobody near your rating, takes the fullest grid', async () => {
      const [a, b, c] = await Promise.all(
        [1, 2, 3].map(() => createUser(app())),
      );
      for (const u of [a, b, c]) await rate(u, 1800, 30);
      const full = await quickLobby([a, b]);
      await quickLobby([c]);

      const me = await createUser(app());
      expect(await quick(me)).toBe(full.id);
    });
  });
});
