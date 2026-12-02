import { Socket } from 'socket.io-client';
import type { TestApp } from '../support/app';
import { emit, waitFor } from '../support/socket';
import { createUser, TestUser } from './user';

export type RaceState = {
  id: string;
  name: string;
  status: string;
  text: string;
  host: { id: string };
  participants: { id: string }[];
  [key: string]: any;
};

export async function createRace(
  app: TestApp,
  host: TestUser,
  body: Record<string, unknown> = {},
): Promise<RaceState> {
  const res = await app
    .http()
    .post('/api/race')
    .set(host.auth)
    .send({ name: 'Piston Cup', subMode: 25, language: 'english', ...body })
    .expect(201);
  return res.body.data;
}

/** Connects `user` and joins the race; returns their socket. */
export async function joinRace(
  app: TestApp,
  user: TestUser,
  raceId: string,
): Promise<Socket> {
  const socket = await app.socket(user.token);
  const ack = await emit<RaceState>(socket, 'race:join', { raceId });
  if (ack.ok === false) throw new Error(`join failed: ${ack.error}`);
  return socket;
}

/** A host and a guest in a lobby, both connected, not started. */
export type Lobby = {
  host: TestUser;
  guest: TestUser;
  race: RaceState;
  hostSocket: Socket;
  guestSocket: Socket;
};

export async function createLobby(
  app: TestApp,
  body: Record<string, unknown> = {},
): Promise<Lobby> {
  const host = await createUser(app, { name: 'Host' });
  const guest = await createUser(app, { name: 'Guest' });
  const race = await createRace(app, host, body);
  const hostSocket = await joinRace(app, host, race.id);
  const guestSocket = await joinRace(app, guest, race.id);
  return { host, guest, race, hostSocket, guestSocket };
}

/** Starts the race and resolves once it's running (after the countdown). */
export async function startRace(
  host: Socket,
  watcher: Socket,
  raceId: string,
): Promise<RaceState> {
  const running = waitFor<RaceState>(
    watcher,
    'race:state',
    s => s.status === 'RUNNING',
  );
  const ack = await emit<RaceState>(host, 'race:start', { raceId });
  if (ack.ok === false) throw new Error(`start failed: ${ack.error}`);
  return running;
}

/** The race's text (hidden until the countdown) straight from the store. */
export async function raceText(app: TestApp, raceId: string) {
  const race = await app.prisma.race.findUniqueOrThrow({
    where: { id: raceId },
  });
  return race.text;
}

/** A finished race stored directly (for tests about what happens after). */
export async function storeFinishedRace(
  app: TestApp,
  host: { id: string },
  racers: { id: string }[],
  overrides: { name?: string } = {},
) {
  const participants = racers.map(r => r.id);
  const race = await app.prisma.race.create({
    data: {
      name: overrides.name ?? 'Finished race',
      subMode: 25,
      language: 'english',
      startTime: new Date(),
      status: 'FINISHED',
      participants,
      userId: host.id,
    },
  });
  await app.prisma.raceResult.createMany({
    data: racers.map((r, i) => ({
      raceId: race.id,
      userId: r.id,
      wordsTyped: 25,
      completionTime: 20_000 + i * 1000,
      wpm: 60 - i,
      accuracy: 98,
      rank: i + 1,
    })),
  });
  return race;
}
