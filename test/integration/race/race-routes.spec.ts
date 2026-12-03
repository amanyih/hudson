import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { setUpApp } from '../../support/app';
import { createUser, TestUser } from '../../factories/user';
import { createRace, joinRace, storeFinishedRace } from '../../factories/race';

/**
 * The race routes over HTTP. The live flow (joining, starting, progress,
 * finishing, chat) is in live-racing.spec.ts.
 */
describe('Race routes', () => {
  const app = setUpApp();
  const http = () => app().http();
  const state = async (user: TestUser, id: string) =>
    (await http().get(`/api/race/${id}`).set(user.auth).expect(200)).body.data;

  describe('POST /api/race', () => {
    it('creates a waiting lobby with the host in it and sensible defaults', async () => {
      const host = await createUser(app());
      const race = (
        await http().post('/api/race').set(host.auth).send({}).expect(201)
      ).body.data;
      expect(race).toMatchObject({
        status: 'WAITING',
        subMode: 25,
        language: 'english',
        isPublic: true,
        text: '',
        host: expect.objectContaining({ id: host.id }),
      });
      expect(race.name).toEqual(expect.any(String));
      expect(race.participants.map((p: { id: string }) => p.id)).toEqual([
        host.id,
      ]);
    });

    it.each([
      ['a name over 60 characters', { name: 'x'.repeat(61) }],
      ['an empty name', { name: '   ' }],
      ['fewer than 10 words', { subMode: 9 }],
      ['more than 300 words', { subMode: 301 }],
      ['an unknown language', { language: 'klingon' }],
      ['an unknown win rule', { winRule: 'LUCK' }],
      ['a minimum accuracy under 50', { minAccuracy: 49 }],
      ['an unknown template', { template: 'drag_race' }],
      [
        'more than 20 invites',
        { invitedUsers: Array.from({ length: 21 }, () => randomUUID()) },
      ],
      ['an invite that is not a user id', { invitedUsers: ['sally'] }],
      ['a description over 200 characters', { description: 'x'.repeat(201) }],
    ])('rejects %s', async (_, body) => {
      const host = await createUser(app());
      await http().post('/api/race').set(host.auth).send(body).expect(400);
    });

    it('requires signing in', async () => {
      await http().post('/api/race').send({}).expect(401);
    });
  });

  describe('GET /api/race/:id', () => {
    it('shows a lobby to anyone signed in, with the text still hidden', async () => {
      const host = await createUser(app());
      const race = await createRace(app(), host);
      const seen = await state(await createUser(app()), race.id);
      expect(seen).toMatchObject({ id: race.id, status: 'WAITING', text: '' });
    });

    it('answers 404 for an unknown race and 400 for a bad id', async () => {
      const user = await createUser(app());
      await http().get(`/api/race/${randomUUID()}`).set(user.auth).expect(404);
      await http().get('/api/race/lobby').set(user.auth).expect(400);
    });
  });

  describe('PATCH /api/race/:id (lobby settings)', () => {
    it('lets the host change the settings while waiting', async () => {
      const host = await createUser(app());
      const race = await createRace(app(), host);
      const res = await http()
        .patch(`/api/race/${race.id}`)
        .set(host.auth)
        .send({
          name: 'Renamed Cup',
          subMode: 50,
          language: 'spanish',
          hasPunctuation: true,
        })
        .expect(200);
      expect(res.body.data).toMatchObject({
        name: 'Renamed Cup',
        subMode: 50,
        language: 'spanish',
        hasPunctuation: true,
      });
      const stored = await app().prisma.race.findUniqueOrThrow({
        where: { id: race.id },
      });
      expect(stored.text.split(' ')).toHaveLength(50);
    });

    it('is for the host only', async () => {
      const race = await createRace(app(), await createUser(app()));
      const res = await http()
        .patch(`/api/race/${race.id}`)
        .set((await createUser(app())).auth)
        .send({ name: 'Mine now' })
        .expect(403);
      expect(res.body.message).toMatch(/only the host/i);
    });

    it('is closed once the race has started', async () => {
      const host = await createUser(app());
      const race = await createRace(app(), host);
      await app().prisma.race.update({
        where: { id: race.id },
        data: { status: 'RUNNING' },
      });
      await http()
        .patch(`/api/race/${race.id}`)
        .set(host.auth)
        .send({ name: 'Too late' })
        .expect(400);
    });

    it('validates the settings like creating does', async () => {
      const host = await createUser(app());
      const race = await createRace(app(), host);
      await http()
        .patch(`/api/race/${race.id}`)
        .set(host.auth)
        .send({ subMode: 5 })
        .expect(400);
    });
  });

  describe('PATCH /api/race/:id/name (your name in one race)', () => {
    it('sets your name for this race only', async () => {
      const host = await createUser(app(), { name: 'Profile Name' });
      const race = await createRace(app(), host);
      await http()
        .patch(`/api/race/${race.id}/name`)
        .set(host.auth)
        .send({ name: '  Lightning  ' })
        .expect(200);
      const seat = (await state(host, race.id)).participants.find(
        (p: { id: string }) => p.id === host.id,
      );
      expect(seat.displayName).toBe('Lightning');
      const profile = await app().prisma.userData.findUniqueOrThrow({
        where: { userId: host.id },
      });
      expect(profile.displayName).toBe('Profile Name');
    });

    it('is only for racers in the race, and up to 24 characters', async () => {
      const host = await createUser(app());
      const race = await createRace(app(), host);
      await http()
        .patch(`/api/race/${race.id}/name`)
        .set((await createUser(app())).auth)
        .send({ name: 'Intruder' })
        .expect(403);
      await http()
        .patch(`/api/race/${race.id}/name`)
        .set(host.auth)
        .send({ name: 'x'.repeat(25) })
        .expect(400);
    });

    it('cannot change once the race is running', async () => {
      const host = await createUser(app());
      const race = await createRace(app(), host);
      await app().prisma.race.update({
        where: { id: race.id },
        data: { status: 'RUNNING' },
      });
      await http()
        .patch(`/api/race/${race.id}/name`)
        .set(host.auth)
        .send({ name: 'Late' })
        .expect(400);
    });
  });

  describe('POST /api/race/:id/invite', () => {
    it('invites people once, skipping yourself, racers and unknown ids', async () => {
      const host = await createUser(app());
      const friend = await createUser(app());
      const race = await createRace(app(), host);
      const res = await http()
        .post(`/api/race/${race.id}/invite`)
        .set(host.auth)
        .send({ userIds: [friend.id, friend.id, host.id, randomUUID()] })
        .expect(201);
      expect(res.body.data.id).toBe(race.id);
      const stored = await app().prisma.race.findUniqueOrThrow({
        where: { id: race.id },
      });
      expect(stored.invitedUsers).toEqual([friend.id]);
      await http()
        .post(`/api/race/${race.id}/invite`)
        .set(host.auth)
        .send({ userIds: [friend.id] })
        .expect(201);
      expect(
        await app().prisma.notification.count({
          where: { userId: friend.id, kind: 'race_invite' },
        }),
      ).toBe(1);
    });

    it('is for racers in the lobby, before it starts', async () => {
      const host = await createUser(app());
      const outsider = await createUser(app());
      const race = await createRace(app(), host);
      await http()
        .post(`/api/race/${race.id}/invite`)
        .set(outsider.auth)
        .send({ userIds: [] })
        .expect(403);
      await app().prisma.race.update({
        where: { id: race.id },
        data: { status: 'RUNNING' },
      });
      await http()
        .post(`/api/race/${race.id}/invite`)
        .set(host.auth)
        .send({ userIds: [outsider.id] })
        .expect(400);
    });

    it('rejects more than 20 people or ids that are not user ids', async () => {
      const host = await createUser(app());
      const race = await createRace(app(), host);
      await http()
        .post(`/api/race/${race.id}/invite`)
        .set(host.auth)
        .send({ userIds: ['bob'] })
        .expect(400);
      await http()
        .post(`/api/race/${race.id}/invite`)
        .set(host.auth)
        .send({ userIds: Array.from({ length: 21 }, () => randomUUID()) })
        .expect(400);
    });
  });

  describe('DELETE /api/race/:id (cancel)', () => {
    it('lets the host cancel a waiting lobby', async () => {
      const host = await createUser(app());
      const race = await createRace(app(), host);
      await http().delete(`/api/race/${race.id}`).set(host.auth).expect(200);
      const stored = await app().prisma.race.findUniqueOrThrow({
        where: { id: race.id },
      });
      expect(stored.status).toBe('CANCELLED');
    });

    it('is for the host only, and only before the start', async () => {
      const host = await createUser(app());
      const race = await createRace(app(), host);
      await http()
        .delete(`/api/race/${race.id}`)
        .set((await createUser(app())).auth)
        .expect(403);
      await app().prisma.race.update({
        where: { id: race.id },
        data: { status: 'RUNNING' },
      });
      await http().delete(`/api/race/${race.id}`).set(host.auth).expect(400);
    });
  });

  describe('POST /api/race/:id/rematch', () => {
    it('opens a fresh lobby with the same settings once the race is over', async () => {
      const host = await createUser(app());
      const finished = await storeFinishedRace(app(), host, [host]);
      const res = await http()
        .post(`/api/race/${finished.id}/rematch`)
        .set(host.auth)
        .expect(201);
      expect(res.body.data).toMatchObject({
        status: 'WAITING',
        subMode: 25,
        language: 'english',
      });
      expect(res.body.data.id).not.toBe(finished.id);
      const old = await app().prisma.race.findUniqueOrThrow({
        where: { id: finished.id },
      });
      expect(old.rematchId).toBe(res.body.data.id);
    });

    it('is for the host, after the finish', async () => {
      const host = await createUser(app());
      const finished = await storeFinishedRace(app(), host, [host]);
      await http()
        .post(`/api/race/${finished.id}/rematch`)
        .set((await createUser(app())).auth)
        .expect(403);
      const waiting = await createRace(app(), host);
      await http()
        .post(`/api/race/${waiting.id}/rematch`)
        .set(host.auth)
        .expect(400);
    });
  });

  describe('GET /api/race/:id/card (link previews)', () => {
    it('summarises a race publicly, with its podium', async () => {
      const host = await createUser(app(), { name: 'Card Host' });
      const other = await createUser(app(), { name: 'Runner Up' });
      const race = await storeFinishedRace(app(), host, [host, other], {
        name: 'Card Cup',
      });
      const card = (await http().get(`/api/race/${race.id}/card`).expect(200))
        .body.data;
      expect(card).toMatchObject({
        id: race.id,
        name: 'Card Cup',
        status: 'FINISHED',
        host: 'Card Host',
        racers: 2,
        subMode: 25,
        language: 'english',
      });
      expect(card.podium).toEqual([
        { rank: 1, name: 'Card Host', wpm: 60, accuracy: 98 },
        { rank: 2, name: 'Runner Up', wpm: 59, accuracy: 98 },
      ]);
    });

    it('answers 404 for an unknown race', async () => {
      await http().get(`/api/race/${randomUUID()}/card`).expect(404);
    });
  });

  describe('GET /api/race/pulse', () => {
    it('counts open lobbies, live races and racers online, publicly', async () => {
      const host = await createUser(app());
      const race = await createRace(app(), host);
      await joinRace(app(), host, race.id);
      await createRace(app(), await createUser(app()), { isPublic: false });
      const pulse = (await http().get('/api/race/pulse').expect(200)).body.data;
      expect(pulse).toMatchObject({
        open: 1,
        racing: 0,
        racersOnline: 1,
        racesToday: 0,
      });
    });
  });

  describe('GET /api/race/results/me', () => {
    it('lists your race results', async () => {
      const me = await createUser(app());
      await storeFinishedRace(app(), me, [me]);
      await storeFinishedRace(app(), me, [me]);
      const rows = (
        await http().get('/api/race/results/me').set(me.auth).expect(200)
      ).body.data;
      expect(rows).toHaveLength(2);
      expect(
        (
          await http()
            .get('/api/race/results/me')
            .query({ limit: 1 })
            .set(me.auth)
        ).body.data,
      ).toHaveLength(1);
    });

    it('rejects a limit that is not a positive whole number', async () => {
      const me = await createUser(app());
      for (const limit of ['many', 0]) {
        await http()
          .get('/api/race/results/me')
          .query({ limit })
          .set(me.auth)
          .expect(400);
      }
    });
  });

  describe('GET /api/race (the race list)', () => {
    const list = async (query: object = {}, user?: TestUser) => {
      const req = http().get('/api/race').query(query);
      return (await (user ? req.set(user.auth) : req).expect(200)).body.data;
    };
    const names = (rows: { name: string }[]) => rows.map(r => r.name).sort();

    it('lists public lobbies to anyone, and your private ones to you', async () => {
      const host = await createUser(app());
      await createRace(app(), host, { name: 'Open Lobby' });
      await createRace(app(), host, { name: 'Secret Lobby', isPublic: false });
      expect(names(await list())).toEqual(['Open Lobby']);
      expect(names(await list({}, host))).toEqual([
        'Open Lobby',
        'Secret Lobby',
      ]);
      expect(names(await list({}, await createUser(app())))).toEqual([
        'Open Lobby',
      ]);
    });

    it('searches by race name, host name or @username', async () => {
      const host = await createUser(app(), {
        name: 'Doc Hudson',
        username: 'fabulous_doc',
      });
      await createRace(app(), host, { name: 'Piston Cup' });
      // A fixed handle: generated ones can contain words like "piston".
      const other = await createUser(app(), { username: 'other_host' });
      await createRace(app(), other, { name: 'Other Race' });
      expect(names(await list({ q: 'piston' }))).toEqual(['Piston Cup']);
      expect(names(await list({ q: 'Doc' }))).toEqual(['Piston Cup']);
      expect(names(await list({ q: '@fabulous_doc' }))).toEqual(['Piston Cup']);
    });

    it('filters by language and win rule', async () => {
      const host = await createUser(app());
      await createRace(app(), host, { name: 'Spanish', language: 'spanish' });
      await createRace(app(), host, { name: 'Precise', winRule: 'PRECISION' });
      expect(names(await list({ language: 'spanish' }))).toEqual(['Spanish']);
      expect(names(await list({ winRule: 'PRECISION' }))).toEqual(['Precise']);
    });

    it('rejects unknown filters', async () => {
      for (const query of [
        { status: 'done' },
        { language: 'klingon' },
        { q: 'x'.repeat(61) },
      ]) {
        await http().get('/api/race').query(query).expect(400);
      }
    });
  });
});
