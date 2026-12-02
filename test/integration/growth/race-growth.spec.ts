import { beforeAll, describe, expect, it } from 'vitest';
import { setUpApp } from '../../support/app';
import { bearer } from '../../support/auth';
import { emit, waitFor } from '../../support/socket';
import { tokenFor } from '../../factories/user';

/** A Better Auth identity (provisioned on its first request). */
const racer = (
  options: {
    name?: string;
    email?: string;
    sub?: string;
    emailVerified?: boolean;
    isAnonymous?: boolean;
  } = {},
) =>
  tokenFor({
    name: options.name,
    email: options.email,
    sub: options.sub,
    verified: options.emailVerified,
    guest: options.isAnonymous,
  });

type State = { id: string; status: string; text: string };

describe('Growth from races', () => {
  const app = setUpApp();
  const admin = `admin-${Date.now()}@example.test`;

  beforeAll(async () => {
    process.env.ADMIN_EMAILS = admin;
  });

  const thisWeek = async (token: string) => {
    const res = await app()
      .http()
      .get('/api/growth/weekly?weeks=2')
      .set(bearer(token))
      .expect(200);
    return res.body.data.at(-1);
  };

  it('counts races, link arrivals, challenges and shares; admins only', async () => {
    const boss = await racer({ email: admin, name: 'Boss' });
    const host = await racer({ name: 'Host' });
    const before = await thisWeek(boss.token);

    const race = (
      await app()
        .http()
        .post('/api/race')
        .set(bearer(host.token))
        .send({ subMode: 25 })
        .expect(201)
    ).body.data as State;

    // Two brand-new racers (one a guest) arrive through the link.
    for (const extra of [{}, { isAnonymous: true }]) {
      const arrival = await racer(extra);
      const socket = await app().socket(arrival.token);
      expect((await emit(socket, 'race:join', { raceId: race.id })).ok).toBe(
        true,
      );
      socket.disconnect();
    }
    // A challenge lobby and two shares.
    await app()
      .http()
      .post('/api/race')
      .set(bearer(host.token))
      .send({ subMode: 25, origin: 'challenge' })
      .expect(201);
    await app()
      .http()
      .post('/api/growth/share')
      .send({ target: 'test', method: 'image' })
      .expect(204);
    await app()
      .http()
      .post('/api/growth/share')
      .set(bearer(host.token))
      .send({ target: 'race', method: 'link', raceId: race.id })
      .expect(204);
    await new Promise(r => setTimeout(r, 300));

    const after = await thisWeek(boss.token);
    expect(after.racesCreated - before.racesCreated).toBe(2);
    expect(after.linkArrivals - before.linkArrivals).toBe(2);
    expect(after.challenges - before.challenges).toBe(1);
    expect(after.shares - before.shares).toBe(2);
    expect(after.arrivalsPerRace).toBeGreaterThan(0);

    // Only admins see the numbers.
    await app()
      .http()
      .get('/api/growth/weekly')
      .set(bearer(host.token))
      .expect(403);
    await app()
      .http()
      .post('/api/growth/share')
      .send({ target: 'everything', method: 'link' })
      .expect(400);
  });

  it('shows a public card for shared race links', async () => {
    const host = await racer({ name: 'Card Host' });
    const guest = await racer({ name: 'Card Guest' });
    const race = (
      await app()
        .http()
        .post('/api/race')
        .set(bearer(host.token))
        .send({ name: 'Preview Cup', subMode: 25 })
        .expect(201)
    ).body.data as State;
    const lobby = (
      await app().http().get(`/api/race/${race.id}/card`).expect(200)
    ).body.data;
    expect(lobby).toMatchObject({
      name: 'Preview Cup',
      status: 'WAITING',
      host: 'Card Host',
      racers: 1,
      podium: [],
    });

    const hostSocket = await app().socket(host.token);
    const guestSocket = await app().socket(guest.token);
    await emit(hostSocket, 'race:join', { raceId: race.id });
    await emit(guestSocket, 'race:join', { raceId: race.id });
    const running = waitFor<State>(
      guestSocket,
      'race:state',
      s => s.status === 'RUNNING',
    );
    await emit(hostSocket, 'race:start', { raceId: race.id });
    const text = (await running).text;
    const finished = waitFor<State>(
      hostSocket,
      'race:state',
      s => s.status === 'FINISHED',
    );
    await new Promise(r => setTimeout(r, 300));
    for (const socket of [hostSocket, guestSocket]) {
      await emit(socket, 'race:finish', {
        raceId: race.id,
        typedText: text,
        mistakes: 0,
      });
      await new Promise(r => setTimeout(r, 300));
    }
    await finished;
    const done = (
      await app().http().get(`/api/race/${race.id}/card`).expect(200)
    ).body.data;
    expect(done.status).toBe('FINISHED');
    expect(done.podium.map((p: { name: string }) => p.name)).toEqual([
      'Card Host',
      'Card Guest',
    ]);
    hostSocket.disconnect();
    guestSocket.disconnect();
  });
});
