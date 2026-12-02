import { describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { Socket } from 'socket.io-client';
import { practiceResult } from '../../fixtures/practice-result';
import { setUpApp } from '../../support/app';
import { bearer, sign } from '../../support/auth';
import { emit, waitFor } from '../../support/socket';
import { tokenFor } from '../../factories/user';

type RaceUser = Awaited<ReturnType<typeof tokenFor>>;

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

type State = {
  id: string;
  status: string;
  text: string;
  host: { id: string };
  quick?: boolean;
  quickStartAt?: string | null;
  participants: {
    id: string;
    ghost?: boolean;
    profileName?: string;
    displayName?: string;
    position?: number;
    finished: boolean;
    connected: boolean;
    place: number | null;
  }[];
  rematchId: string | null;
  results: {
    userId: string;
    ghost?: boolean;
    rank: number;
    wpm: number;
    accuracy: number;
    completionTime: number | null;
    isWinner: boolean;
    score: number;
    mistakes: number;
  }[];
};

describe('Live racing', () => {
  const app = setUpApp();

  async function createRace(
    host: RaceUser,
    body: Record<string, unknown> = {},
  ) {
    const res = await app()
      .http()
      .post('/api/race')
      .set(bearer(host.token))
      .send({ name: 'Piston Cup', subMode: 25, language: 'english', ...body })
      .expect(201);
    return res.body.data as State;
  }

  /** Host + one guest connected and joined, race not yet started. */
  async function lobby() {
    const host = await racer({ name: 'Host' });
    const guest = await racer({ name: 'Guest' });
    const race = await createRace(host);
    const hostSocket = await app().socket(host.token);
    const guestSocket = await app().socket(guest.token);
    expect((await emit(hostSocket, 'race:join', { raceId: race.id })).ok).toBe(
      true,
    );
    const joined = await emit<State>(guestSocket, 'race:join', {
      raceId: race.id,
    });
    expect(joined.ok).toBe(true);
    return { host, guest, race, hostSocket, guestSocket };
  }

  async function startAndRun(
    hostSocket: Socket,
    guestSocket: Socket,
    raceId: string,
  ) {
    const running = waitFor<State>(
      guestSocket,
      'race:state',
      s => s.status === 'RUNNING',
    );
    const started = await emit<State>(hostSocket, 'race:start', { raceId });
    expect(started.ok && started.data.status).toBe('COUNTDOWN');
    return running;
  }

  it('rejects unauthenticated sockets', async () => {
    await expect(app().socket('garbage')).rejects.toThrow('Unauthorized');
  });

  it('creates races with real text that is hidden until the countdown', async () => {
    const host = await racer();
    const race = await createRace(host, {
      subMode: 50,
      hasNumbers: true,
      hasPunctuation: true,
    });
    expect(race.status).toBe('WAITING');
    expect(race.text).toBe('');
    const stored = await app().prisma.race.findUnique({
      where: { id: race.id },
    });
    expect(stored.text.split(' ')).toHaveLength(50);

    await app()
      .http()
      .post('/api/race')
      .set(bearer(host.token))
      .send({ name: 'Bad', subMode: 500, language: 'english' })
      .expect(400);
  });

  it('runs a full race: lobby, countdown, live progress, server-scored results', async () => {
    const { race, host, guest, hostSocket, guestSocket } = await lobby();
    const hostId = (
      await app().prisma.user.findFirst({
        where: { betterAuthSubject: host.sub },
      })
    ).id;
    const guestId = (
      await app().prisma.user.findFirst({
        where: { betterAuthSubject: guest.sub },
      })
    ).id;

    const notHost = await emit(guestSocket, 'race:start', { raceId: race.id });
    expect(notHost).toEqual({
      ok: false,
      error: 'Only the host can start this race',
    });

    const running = await startAndRun(hostSocket, guestSocket, race.id);
    const text = running.text;
    expect(text.split(' ')).toHaveLength(25);
    expect(running.participants.map(p => p.connected)).toEqual([true, true]);

    // Live progress is relayed to the room in batches.
    type Batch = {
      raceId: string;
      updates: { userId: string; position: number }[];
    };
    const seen = waitFor<Batch>(hostSocket, 'race:progress-batch', b =>
      b.updates.some(u => u.userId === guestId),
    );
    await emit(guestSocket, 'race:progress', { raceId: race.id, position: 10 });
    expect((await seen).updates.find(u => u.userId === guestId)).toMatchObject({
      position: 10,
    });

    // Partial text is refused; the host finishes perfectly, the guest with typos.
    const partial = await emit(hostSocket, 'race:finish', {
      raceId: race.id,
      typedText: 'abc',
    });
    expect(partial.ok).toBe(false);

    await new Promise(r => setTimeout(r, 400)); // keep WPM human
    const crossed = await emit<State>(hostSocket, 'race:finish', {
      raceId: race.id,
      typedText: text,
    });
    expect(crossed.ok).toBe(true);
    // The finishing order is public as soon as someone crosses the line.
    const placed = crossed.ok ? crossed.data.participants : [];
    expect(placed.find(p => p.id === hostId)?.place).toBe(1);
    expect(placed.find(p => p.id === guestId)?.place).toBeNull();
    const again = await emit(hostSocket, 'race:finish', {
      raceId: race.id,
      typedText: text,
    });
    expect(again).toEqual({
      ok: false,
      error: 'You already finished this race',
    });

    const finished = waitFor<State>(
      hostSocket,
      'race:state',
      s => s.status === 'FINISHED',
    );
    // Racers may leave mistakes behind; they cost accuracy (and score).
    const typo = 'x' + text.slice(1);
    expect(
      (
        await emit(guestSocket, 'race:finish', {
          raceId: race.id,
          typedText: typo,
          mistakes: 3,
        })
      ).ok,
    ).toBe(true);
    const final = await finished;

    expect(final.results).toEqual([
      expect.objectContaining({
        userId: hostId,
        rank: 1,
        isWinner: true,
        accuracy: 100,
      }),
      expect.objectContaining({ userId: guestId, rank: 2, isWinner: false }),
    ]);
    expect(final.results[1].accuracy).toBeLessThan(100);
    expect(final.results[1].mistakes).toBe(3);
    expect(final.results[0].wpm).toBeGreaterThan(0);
    expect(final.results[0].score).toBe(final.results[0].wpm);

    // Winner gets the badge, both get race XP.
    const winner = (
      await app().http().get('/api/user/me').set(bearer(host.token))
    ).body.data;
    expect(winner.UserAchievement.map(a => a.Badge.key)).toContain(
      'race_first_win',
    );
    expect(winner.UserAchievement.map(a => a.Badge.key)).toContain(
      'race_first_finish',
    );
    const badgeXp = winner.UserAchievement.reduce(
      (sum: number, a: { Badge: { xp: number } }) => sum + a.Badge.xp,
      0,
    );
    expect(winner.UserData.xp).toBe(20 + 50 + badgeXp);

    // The races page pulse shows the latest winner (public, no login).
    const pulse = (await app().http().get('/api/race/pulse').expect(200)).body
      .data;
    expect(pulse.recent[0]).toMatchObject({
      raceId: race.id,
      racers: 2,
      winner: { id: hostId, displayName: 'Host' },
    });

    const history = (
      await app().http().get('/api/race/results/me').set(bearer(guest.token))
    ).body.data;
    expect(history[0]).toMatchObject({
      rank: 2,
      race: { name: 'Piston Cup', racers: 2 },
    });

    // Everyone is told where they placed.
    const titles = async (user: RaceUser) =>
      (
        await app().http().get('/api/notification').set(bearer(user.token))
      ).body.data.map((n: { title: string }) => n.title);
    expect(await titles(host)).toContain('You won "Piston Cup"!');
    expect(await titles(guest)).toContain('You finished 2nd of 2');

    // Rematch: only the host starts it; asking twice gives the same lobby.
    await app()
      .http()
      .post(`/api/race/${race.id}/rematch`)
      .set(bearer(guest.token))
      .expect(403);
    const rematchState = waitFor<State>(
      hostSocket,
      'race:state',
      s => !!s.rematchId,
    );
    const first = (
      await app()
        .http()
        .post(`/api/race/${race.id}/rematch`)
        .set(bearer(host.token))
        .expect(201)
    ).body.data;
    expect(first).toMatchObject({
      name: 'Piston Cup (rematch)',
      status: 'WAITING',
      subMode: 25,
      winRule: 'SCORE',
    });
    expect(first.invitedUsers).toHaveLength(1);
    expect(first.invitedUsers).not.toContain(hostId);
    expect((await rematchState).rematchId).toBe(first.id);
    const second = (
      await app()
        .http()
        .post(`/api/race/${race.id}/rematch`)
        .set(bearer(host.token))
        .expect(201)
    ).body.data;
    expect(second.id).toBe(first.id);
    expect(await titles(guest)).toContain('Rematch');
  });

  it('creates a race from defaults and lets the host tune the lobby', async () => {
    const host = await racer({ name: 'Host' });
    const guest = await racer({ name: 'Guest' });
    const friend = await racer({ name: 'Friend' });
    const friendId = (
      await app().http().get('/api/user/me').set(bearer(friend.token))
    ).body.data.id;

    const race = (
      await app()
        .http()
        .post('/api/race')
        .set(bearer(host.token))
        .send({})
        .expect(201)
    ).body.data;
    expect(race.name).toMatch(/^\w+ [\w ]+$/);
    expect(race).toMatchObject({
      subMode: 25,
      language: 'english',
      isPublic: true,
    });
    const before = await app().prisma.race.findUniqueOrThrow({
      where: { id: race.id },
    });

    const updated = (
      await app()
        .http()
        .patch(`/api/race/${race.id}`)
        .set(bearer(host.token))
        .send({ name: 'Sunday Cup', subMode: 50, hasPunctuation: true })
        .expect(200)
    ).body.data;
    expect(updated).toMatchObject({
      name: 'Sunday Cup',
      subMode: 50,
      hasPunctuation: true,
    });
    const after = await app().prisma.race.findUniqueOrThrow({
      where: { id: race.id },
    });
    expect(after.text).not.toBe(before.text);
    expect(after.text.split(' ')).toHaveLength(50);

    // Renaming alone keeps the text.
    await app()
      .http()
      .patch(`/api/race/${race.id}`)
      .set(bearer(host.token))
      .send({ name: 'Monday Cup' })
      .expect(200);
    expect(
      (await app().prisma.race.findUniqueOrThrow({ where: { id: race.id } }))
        .text,
    ).toBe(after.text);

    await app()
      .http()
      .patch(`/api/race/${race.id}`)
      .set(bearer(guest.token))
      .send({ name: 'Mine now' })
      .expect(403);
    await app()
      .http()
      .patch(`/api/race/${race.id}`)
      .set(bearer(host.token))
      .send({ subMode: 7 })
      .expect(400);

    // Invites from the lobby: only racers can invite, and invitees are told.
    await app()
      .http()
      .post(`/api/race/${race.id}/invite`)
      .set(bearer(guest.token))
      .send({ userIds: [friendId] })
      .expect(403);
    const invited = (
      await app()
        .http()
        .post(`/api/race/${race.id}/invite`)
        .set(bearer(host.token))
        .send({ userIds: [friendId, friendId] })
        .expect(201)
    ).body.data;
    expect(invited.invitedUsers).toEqual([friendId]);
    const notes = (
      await app().http().get('/api/notification').set(bearer(friend.token))
    ).body.data;
    expect(notes[0]).toMatchObject({
      title: 'Race invitation',
      targetUrl: `/typing/race/${race.id}`,
    });
  });

  it('watching a race does not join it', async () => {
    const host = await racer({ name: 'Host' });
    const visitor = await racer({ name: 'Visitor' });
    const race = await createRace(host);
    const socket = await app().socket(visitor.token);
    const watched = await emit<State>(socket, 'race:watch', {
      raceId: race.id,
    });
    expect(watched.ok && watched.data.participants).toHaveLength(1);
    const joined = await emit<State>(socket, 'race:join', { raceId: race.id });
    expect(joined.ok && joined.data.participants).toHaveLength(2);
  });

  it('lists public races to guests without exposing private ones', async () => {
    const host = await racer({ name: 'Host' });
    const open = await createRace(host, { name: 'Open Cup' });
    await createRace(host, { name: 'Secret Cup', isPublic: false });

    const asGuest = (await app().http().get('/api/race').expect(200)).body.data;
    expect(asGuest.map((r: { name: string }) => r.name)).toEqual(['Open Cup']);
    expect(asGuest[0]).toMatchObject({ id: open.id, participantCount: 1 });

    const asHost = (
      await app().http().get('/api/race').set(bearer(host.token)).expect(200)
    ).body.data;
    expect(asHost).toHaveLength(2);

    // Lobbies left waiting for hours drop off the list.
    await app().prisma.race.update({
      where: { id: open.id },
      data: { createdAt: new Date(Date.now() - 3 * 60 * 60 * 1000) },
    });
    expect(
      (await app().http().get('/api/race').expect(200)).body.data,
    ).toHaveLength(0);
    expect(
      (await app().http().get('/api/race/pulse').expect(200)).body.data.open,
    ).toBe(0);
    await app().prisma.race.update({
      where: { id: open.id },
      data: { createdAt: new Date() },
    });

    // A bad token on a public route is treated as a guest, not an error.
    const badToken = (
      await app().http().get('/api/race').set(bearer('nope')).expect(200)
    ).body.data;
    expect(badToken).toHaveLength(1);

    await app()
      .http()
      .post(`/api/race/${open.id}/rematch`)
      .set(bearer(host.token))
      .expect(400);
  });

  it('ranks by score: a fast but sloppy first finisher can lose', async () => {
    const { host, guest, race, hostSocket, guestSocket } = await lobby();
    const hostId = (
      await app().http().get('/api/user/me').set(bearer(host.token))
    ).body.data.id;
    const running = await startAndRun(hostSocket, guestSocket, race.id);
    const text = running.text;
    const finished = waitFor<State>(
      hostSocket,
      'race:state',
      s => s.status === 'FINISHED',
    );
    await new Promise(r => setTimeout(r, 300));
    // Guest crosses first, but mashed: almost nothing is right.
    const mashed = Array.from(text)
      .map((c, i) => (i % 2 ? 'z' : c))
      .join('');
    expect(
      (
        await emit(guestSocket, 'race:finish', {
          raceId: race.id,
          typedText: mashed,
          mistakes: 0,
        })
      ).ok,
    ).toBe(true);
    await new Promise(r => setTimeout(r, 400));
    expect(
      (
        await emit(hostSocket, 'race:finish', {
          raceId: race.id,
          typedText: text,
          mistakes: 2,
        })
      ).ok,
    ).toBe(true);
    const final = await finished;
    expect(final.results[0]).toMatchObject({ userId: hostId, isWinner: true });
    expect(final.results[1].score).toBeLessThan(final.results[0].score);
    // Live finishing order still shows who crossed first.
    expect(final.participants.find(p => p.id !== hostId)?.place).toBe(1);
    void guest;
  });

  it.each([
    [90, 'guest'],
    [97, 'host'],
  ])(
    'first past the post at %i%% minimum accuracy: %s wins',
    async (minAccuracy, expected) => {
      const { host, guest, race, hostSocket, guestSocket } = await lobby();
      await app()
        .http()
        .patch(`/api/race/${race.id}`)
        .set(bearer(host.token))
        .send({ winRule: 'FIRST_PAST_POST', minAccuracy })
        .expect(200);
      const idOf = async (u: RaceUser) =>
        (await app().http().get('/api/user/me').set(bearer(u.token))).body.data
          .id as string;
      const ids = { host: await idOf(host), guest: await idOf(guest) };
      const running = await startAndRun(hostSocket, guestSocket, race.id);
      const text = running.text;
      const finished = waitFor<State>(
        hostSocket,
        'race:state',
        s => s.status === 'FINISHED',
      );
      await new Promise(r => setTimeout(r, 300));
      // Guest crosses first at about 95% accuracy…
      const guestDone = await emit(guestSocket, 'race:finish', {
        raceId: race.id,
        typedText: text,
        mistakes: Math.ceil(text.length * 0.05),
      });
      expect(guestDone.ok).toBe(true);
      await new Promise(r => setTimeout(r, 400));
      // …the host follows with a clean run.
      const hostDone = await emit(hostSocket, 'race:finish', {
        raceId: race.id,
        typedText: text,
        mistakes: 0,
      });
      expect(hostDone.ok).toBe(true);
      const final = await finished;
      expect(final.results[0]).toMatchObject({
        userId: ids[expected as 'host' | 'guest'],
        isWinner: true,
      });
    },
  );

  it('holds up to 50 racers and batches their progress', async () => {
    const host = await racer({ name: 'Big Host' });
    const race = await createRace(host);
    const sockets: Socket[] = [];
    const hostSocket = await app().socket(host.token);
    sockets.push(hostSocket);
    expect((await emit(hostSocket, 'race:join', { raceId: race.id })).ok).toBe(
      true,
    );
    const users = await Promise.all(
      Array.from({ length: 50 }, (_, i) => racer({ name: `Racer ${i}` })),
    );
    for (const [i, user] of users.entries()) {
      const socket = await app().socket(user.token);
      sockets.push(socket);
      const ack = await emit(socket, 'race:join', { raceId: race.id });
      if (i < 49) expect(ack.ok).toBe(true);
      else
        expect(ack).toMatchObject({
          ok: false,
          error: expect.stringMatching(/full/),
        });
    }
    const racers = sockets.slice(0, 50);
    const running = waitFor<State>(
      hostSocket,
      'race:state',
      s => s.status === 'RUNNING',
      15_000,
    );
    await emit(hostSocket, 'race:start', { raceId: race.id });
    expect((await running).participants).toHaveLength(50);

    type Batch = { updates: { userId: string; position: number }[] };
    const batches: Batch[] = [];
    hostSocket.on('race:progress-batch', (b: Batch) => batches.push(b));
    await Promise.all(
      racers.map(s =>
        emit(s, 'race:progress', { raceId: race.id, position: 3 }),
      ),
    );
    await new Promise(r => setTimeout(r, 600));
    const seen = new Set(batches.flatMap(b => b.updates.map(u => u.userId)));
    expect(seen.size).toBe(50);
    // Far fewer messages than racers.
    expect(batches.length).toBeLessThan(10);
    for (const s of sockets) s.disconnect();
  }, 60_000);

  it('finishes without waiting for a racer who disconnected', async () => {
    const { race, hostSocket, guestSocket } = await lobby();
    const running = await startAndRun(hostSocket, guestSocket, race.id);

    await emit(guestSocket, 'race:progress', { raceId: race.id, position: 5 });
    guestSocket.disconnect();
    await new Promise(r => setTimeout(r, 400));

    const finished = waitFor<State>(
      hostSocket,
      'race:state',
      s => s.status === 'FINISHED',
    );
    await emit(hostSocket, 'race:finish', {
      raceId: race.id,
      typedText: running.text,
    });
    const final = await finished;
    expect(final.results.map(r => [r.rank, r.completionTime === null])).toEqual(
      [
        [1, false],
        [2, true],
      ],
    );
  });

  it('keeps what the server saw: a timeline, and corrections as a mistake floor', async () => {
    const { race, hostSocket, guestSocket } = await lobby();
    const running = await startAndRun(hostSocket, guestSocket, race.id);
    // Two steps back (backspaces) the client then "forgets" to report.
    for (const position of [4, 8, 6, 12, 10, 16]) {
      await emit(hostSocket, 'race:progress', { raceId: race.id, position });
      await new Promise(r => setTimeout(r, 260));
    }
    await emit(hostSocket, 'race:finish', {
      raceId: race.id,
      typedText: running.text,
      mistakes: 0,
    });
    const saved = await app().prisma.raceResult.findFirstOrThrow({
      where: { raceId: race.id, completionTime: { not: null } },
    });
    expect(saved.mistakes).toBe(2);
    // Six samples plus the finish, as [ms, position] pairs.
    expect(saved.timeline).toHaveLength(14);
    expect(saved.timeline.filter((_, i) => i % 2 === 1)).toEqual([
      4,
      8,
      6,
      12,
      10,
      16,
      Array.from(running.text).length,
    ]);
  });

  it('a name picked in a lobby is for that race only', async () => {
    const { guest, race, guestSocket } = await lobby();
    const rename = (name: string, token = guest.token) =>
      app()
        .http()
        .patch(`/api/race/${race.id}/name`)
        .set(bearer(token))
        .send({ name });
    const state = (await rename('  Speedy   McQueen ').expect(200)).body.data;
    const me = state.participants.find(
      (p: { id: string }) => p.id !== race.host.id,
    );
    expect(me).toMatchObject({
      displayName: 'Speedy McQueen',
      profileName: 'Guest',
    });
    // The profile keeps its name.
    const profile = (
      await app().http().get('/api/user/me').set(bearer(guest.token))
    ).body.data;
    expect(profile.UserData.displayName).toBe('Guest');
    // Chat in this race uses the race name.
    const sent = await emit<{ displayName: string }>(
      guestSocket,
      'race:message',
      { raceId: race.id, content: 'gl hf' },
    );
    expect(sent.ok && sent.data.displayName).toBe('Speedy McQueen');
    // Clearing it goes back to the profile name.
    const reset = (await rename('').expect(200)).body.data;
    expect(
      reset.participants.find((p: { id: string }) => p.id !== race.host.id),
    ).toMatchObject({ displayName: 'Guest' });
    // Only racers in this race, and only before it starts.
    const outsider = await racer();
    await rename('Nope', outsider.token).expect(403);
  });

  describe('quick race', () => {
    const quick = (user: RaceUser) =>
      app()
        .http()
        .post('/api/race/quick')
        .set(bearer(user.token))
        .send({})
        .expect(201)
        .then(res => res.body.data as State);

    it('puts people who press it together into one lobby that starts sooner', async () => {
      const [a, b, c] = await Promise.all([racer(), racer(), racer()]);
      // Pressed at the same moment: still one lobby.
      const [first, second] = await Promise.all([quick(a), quick(b)]);
      expect(second.id).toBe(first.id);
      const third = await quick(c);
      expect(third.id).toBe(first.id);
      expect(third.quick).toBe(true);
      expect(third.participants).toHaveLength(3);
      // Pressing again doesn't make a second seat or lobby.
      expect((await quick(a)).participants).toHaveLength(3);
      const stored = await app().prisma.race.findUniqueOrThrow({
        where: { id: first.id },
      });
      expect(stored.isPublic).toBe(true);
      // A second racer moved the start up to "soon".
      expect(stored.quickStartAt!.getTime()).toBeLessThanOrEqual(
        Date.now() + 400,
      );
    });

    it('starts by itself, filling seats with labelled ghosts of real runs', async () => {
      // A verified typist's ranked practice run to replay.
      const typist = await racer({ name: 'Recorded Typist' });
      await app()
        .http()
        .post('/api/result')
        .set(bearer(typist.token))
        .send(practiceResult({ wpm: 70 }))
        .expect(201);

      const me = await racer();
      const lobby = await quick(me);
      const socket = await app().socket(me.token);
      const counting = waitFor<State>(
        socket,
        'race:state',
        s => s.status === 'COUNTDOWN',
        5_000,
      );
      expect((await emit(socket, 'race:watch', { raceId: lobby.id })).ok).toBe(
        true,
      );
      const state = await counting;
      const ghosts = state.participants.filter(p => p.ghost);
      expect(ghosts).toHaveLength(1); // only one recording exists
      expect(ghosts[0].id).toMatch(/^ghost-/);
      expect(ghosts[0].displayName).toBe('Recorded Typist');

      // The ghost moves during the race…
      const moved = await waitFor<{
        updates: { userId: string; position: number }[];
      }>(
        socket,
        'race:progress-batch',
        b => b.updates.some(u => u.userId === ghosts[0].id && u.position > 0),
        5_000,
      );
      expect(moved).toBeTruthy();

      // …but never gets a result or a win.
      const running = await app().prisma.race.findUniqueOrThrow({
        where: { id: lobby.id },
      });
      const done = waitFor<State>(
        socket,
        'race:state',
        s => s.status === 'FINISHED',
        5_000,
      );
      await emit(socket, 'race:finish', {
        raceId: lobby.id,
        typedText: running.text,
      });
      const final = await done;
      // The ghost is ranked (it didn't finish in time here) beside the racer…
      expect(final.results).toHaveLength(2);
      expect(final.results[0]).toMatchObject({ rank: 1, isWinner: true });
      expect(final.results[1]).toMatchObject({
        userId: ghosts[0].id,
        ghost: true,
        rank: 2,
        completionTime: null,
        isWinner: false,
      });
      // …but nothing is saved for the typist it replays.
      expect(
        await app().prisma.raceResult.count({ where: { raceId: lobby.id } }),
      ).toBe(1);
    }, 20_000);

    it('never uses the runs of typists who opted out of ghosts', async () => {
      const typist = await racer({ name: 'Private Typist' });
      await app()
        .http()
        .post('/api/result')
        .set(bearer(typist.token))
        .send(practiceResult({ wpm: 70 }))
        .expect(201);
      await app()
        .http()
        .patch('/api/user/me/preferences')
        .set(bearer(typist.token))
        .send({ allowGhost: false })
        .expect(200);

      const me = await racer();
      const lobby = await quick(me);
      const socket = await app().socket(me.token);
      const counting = waitFor<State>(
        socket,
        'race:state',
        s => s.status === 'COUNTDOWN',
        5_000,
      );
      await emit(socket, 'race:watch', { raceId: lobby.id });
      const state = await counting;
      expect(state.participants.filter(p => p.ghost)).toHaveLength(0);
    });

    it('drops a quick lobby that everyone left', async () => {
      const me = await racer();
      const lobby = await quick(me);
      await new Promise(r => setTimeout(r, 1_200));
      const stored = await app().prisma.race.findUniqueOrThrow({
        where: { id: lobby.id },
      });
      expect(stored.status).toBe('CANCELLED');
    });
  });

  it('ends at the deadline even if nobody finishes', async () => {
    const { race, hostSocket, guestSocket } = await lobby();
    await startAndRun(hostSocket, guestSocket, race.id);
    const final = await waitFor<State>(
      hostSocket,
      'race:state',
      s => s.status === 'FINISHED',
      10_000,
    );
    expect(final.results).toHaveLength(2);
    expect(
      final.results.every(r => r.completionTime === null && !r.isWinner),
    ).toBe(true);
  });

  it('rejects implausibly fast finishes', async () => {
    const { race, hostSocket, guestSocket } = await lobby();
    const running = await startAndRun(hostSocket, guestSocket, race.id);
    const res = await emit(hostSocket, 'race:finish', {
      raceId: race.id,
      typedText: running.text,
    });
    expect(res).toEqual({ ok: false, error: 'Result rejected as implausible' });
  });

  it('broadcasts chat with names to the room', async () => {
    const { race, hostSocket, guestSocket } = await lobby();
    const received = waitFor(hostSocket, 'race:message');
    const sent = await emit(guestSocket, 'race:message', {
      raceId: race.id,
      content: '  ka-chow  ',
    });
    expect(sent.ok).toBe(true);
    expect(await received).toMatchObject({
      content: 'ka-chow',
      displayName: 'Guest',
    });

    const empty = await emit(guestSocket, 'race:message', {
      raceId: race.id,
      content: '   ',
    });
    expect(empty.ok).toBe(false);
  });

  it('keeps private races unlisted but open by link, and lets racers leave', async () => {
    const host = await racer();
    const friend = await racer({ name: 'Friend' });
    const stranger = await racer();
    const friendId = (
      await app().http().get('/api/user/me').set(bearer(friend.token))
    ).body.data.id;
    await app().http().get('/api/user/me').set(bearer(stranger.token));

    const race = await createRace(host, {
      isPublic: false,
      invitedUsers: [friendId],
    });
    // Never listed...
    expect(
      (await app().http().get('/api/race').set(bearer(stranger.token))).body
        .data,
    ).toEqual([]);
    // ...but the link works for anyone.
    await app()
      .http()
      .get(`/api/race/${race.id}`)
      .set(bearer(stranger.token))
      .expect(200);

    const invites = (
      await app().http().get('/api/notification').set(bearer(friend.token))
    ).body.data;
    expect(invites[0]).toMatchObject({
      title: 'Race invitation',
      targetUrl: `/typing/race/${race.id}`,
    });

    const friendSocket = await app().socket(friend.token);
    const joined = await emit<State>(friendSocket, 'race:join', {
      raceId: race.id,
    });
    expect(joined.ok && joined.data.participants).toHaveLength(2);
    await emit(friendSocket, 'race:leave', { raceId: race.id });
    const after = (
      await app().http().get(`/api/race/${race.id}`).set(bearer(host.token))
    ).body.data;
    expect(after.participants).toHaveLength(1);

    await app()
      .http()
      .delete(`/api/race/${race.id}`)
      .set(bearer(friend.token))
      .expect(403);
    const cancelled = await app()
      .http()
      .delete(`/api/race/${race.id}`)
      .set(bearer(host.token))
      .expect(200);
    expect(cancelled.body.data.status).toBe('CANCELLED');
  });

  it('lets guests race from a link but keeps them out of search and saving', async () => {
    const host = await racer({ name: 'Host' });
    const guest = await racer({ name: 'Guest 1234', isAnonymous: true });
    const me = (await app().http().get('/api/user/me').set(bearer(guest.token)))
      .body.data;
    expect(me.isGuest).toBe(true);

    const race = await createRace(host, { isPublic: false });
    const socket = await app().socket(guest.token);
    type WithGuest = { participants: { id: string; guest: boolean }[] };
    const joined = await emit<WithGuest>(socket, 'race:join', {
      raceId: race.id,
    });
    expect(joined.ok).toBe(true);
    if (joined.ok) {
      expect(joined.data.participants.find(p => p.id === me.id)).toMatchObject({
        guest: true,
      });
    }

    // Renaming in the lobby is pushed to the room.
    type Named = { participants: { displayName: string }[] };
    const renamed = waitFor<Named>(socket, 'race:state', s =>
      s.participants.some(p => p.displayName === 'Turbo'),
    );
    await app()
      .http()
      .patch('/api/user-data/me')
      .set(bearer(guest.token))
      .send({ displayName: 'Turbo' })
      .expect(200);
    await renamed;

    // No public profile, not findable, can't save practice or add friends.
    await app().http().get(`/api/user/${me.username}`).expect(404);
    await app().http().get(`/api/dashboard/user/${me.username}`).expect(404);
    const search = await app()
      .http()
      .get(`/api/user/invite-search?q=@${me.username}`)
      .set(bearer(host.token))
      .expect(200);
    expect(search.body.data.exact).toBeNull();
    await app()
      .http()
      .post('/api/result')
      .set(bearer(guest.token))
      .send({
        wpm: 60,
        rawWpm: 60,
        accuracy: 97,
        charactersTotal: 200,
        mode: 'WORDS',
        submode: 50,
        punctuation: false,
        numbers: false,
        testLanguage: 'english',
        keySpacing: [],
        keyDuration: [],
        duration: 40_000,
      })
      .expect(403);
    await app()
      .http()
      .post('/api/friend/request')
      .set(bearer(guest.token))
      .send({ username: 'someone_else' })
      .expect(403);
    socket.disconnect();
  });

  it('moves a guest race to the account they sign up for', async () => {
    const host = await racer({ name: 'Host' });
    const guest = await racer({ name: 'Guest 4242', isAnonymous: true });
    const race = await createRace(host);
    const hostSocket = await app().socket(host.token);
    const guestSocket = await app().socket(guest.token);
    await emit(hostSocket, 'race:join', { raceId: race.id });
    await emit(guestSocket, 'race:join', { raceId: race.id });
    const running = await startAndRun(hostSocket, guestSocket, race.id);
    const finished = waitFor<State>(
      hostSocket,
      'race:state',
      s => s.status === 'FINISHED',
    );
    await new Promise(r => setTimeout(r, 300));
    for (const socket of [guestSocket, hostSocket]) {
      await emit(socket, 'race:finish', {
        raceId: race.id,
        typedText: running.text,
        mistakes: 0,
      });
      await new Promise(r => setTimeout(r, 300));
    }
    await finished;
    const guestId = (
      await app().http().get('/api/user/me').set(bearer(guest.token))
    ).body.data.id;

    // The web server signs a claim when the guest signs up.
    const accountSub = randomUUID();
    const claim = await sign({
      sub: accountSub,
      email: `${accountSub}@example.test`,
      name: 'Real Racer',
      emailVerified: true,
      purpose: 'claim-guest',
      claimGuest: guest.sub,
    });
    // A normal session token can't claim anything.
    await app()
      .http()
      .post('/api/user/claim-guest')
      .send({ token: guest.token })
      .expect(401);
    const res = await app()
      .http()
      .post('/api/user/claim-guest')
      .send({ token: claim })
      .expect(200);
    expect(res.body.data).toEqual({ moved: 1 });

    const account = await sign({
      sub: accountSub,
      email: `${accountSub}@example.test`,
      name: 'Real Racer',
      emailVerified: true,
    });
    const races = (
      await app().http().get('/api/dashboard/me/races').set(bearer(account))
    ).body.data;
    expect(
      races.items.map((r: { race: { id: string } }) => r.race.id),
    ).toContain(race.id);
    const after = (
      await app().http().get(`/api/race/${race.id}`).set(bearer(host.token))
    ).body.data as State;
    expect(after.participants.map(p => p.id)).not.toContain(guestId);
    expect(
      await app().prisma.user.findUnique({ where: { id: guestId } }),
    ).toBeNull();
  });

  it('validates socket payloads', async () => {
    const user = await racer();
    const socket = await app().socket(user.token);
    expect(
      await emit(socket, 'race:join', { raceId: 'not-a-uuid' }),
    ).toMatchObject({ ok: false });
    expect(await emit(socket, 'race:join', null)).toMatchObject({ ok: false });
    expect(
      await emit(socket, 'race:progress', {
        raceId: '6f1c2b0e-3a43-4a7a-9f3e-1d2c3b4a5e6f',
        position: -1,
      }),
    ).toMatchObject({ ok: false });
  });

  it('applies templates, marks hand-tuned races custom, and filters the list', async () => {
    const host = await racer({ name: 'Templater' });
    const other = await racer({ name: 'Other' });
    const create = (body: Record<string, unknown>, user = host) =>
      app()
        .http()
        .post('/api/race')
        .set(bearer(user.token))
        .send(body)
        .expect(201);

    const photo = (
      await create({ name: 'Finish Line', template: 'photo-finish' })
    ).body.data;
    expect(photo).toMatchObject({
      subMode: 30,
      winRule: 'FIRST_PAST_POST',
      minAccuracy: 95,
      template: 'photo-finish',
    });

    const patch = (body: Record<string, unknown>) =>
      app()
        .http()
        .patch(`/api/race/${photo.id}`)
        .set(bearer(host.token))
        .send(body)
        .expect(200);
    // Switching template sets everything it covers.
    const precise = (await patch({ template: 'precision' })).body.data;
    expect(precise).toMatchObject({
      subMode: 50,
      hasPunctuation: true,
      winRule: 'PRECISION',
      template: 'precision',
    });
    // Changing a setting by hand makes it custom.
    const custom = (await patch({ winRule: 'SPEED' })).body.data;
    expect(custom).toMatchObject({ winRule: 'SPEED', template: null });
    await app()
      .http()
      .patch(`/api/race/${photo.id}`)
      .set(bearer(host.token))
      .send({ winRule: 'FASTEST' })
      .expect(400);

    await create(
      { name: 'Number Night', template: 'number-rush', language: 'spanish' },
      other,
    );
    const list = async (query: string) =>
      (
        await app().http().get(`/api/race?limit=50&${query}`).expect(200)
      ).body.data.map((r: { name: string }) => r.name);
    expect(await list('q=finish')).toEqual(['Finish Line']);
    expect(await list('q=@other')).toEqual(['Number Night']);
    expect(await list('template=number-rush')).toEqual(['Number Night']);
    expect(await list('template=custom')).toContain('Finish Line');
    expect(await list('language=spanish')).toEqual(['Number Night']);
    expect(await list('winRule=SPEED')).toEqual(['Finish Line']);
    expect(await list('status=live')).toEqual([]);
    expect(await list('minWords=45&maxWords=60')).toEqual(['Finish Line']);
    const [item] = (await app().http().get('/api/race?q=finish')).body.data;
    expect(item.host).toMatchObject({
      displayName: 'Templater',
      races: 0,
      wins: 0,
    });
    expect(item).toHaveProperty('gridWpm', 0);

    const pulse = (await app().http().get('/api/race/pulse')).body.data;
    expect(pulse).toHaveProperty('racesToday');
    expect(pulse).toHaveProperty('fastestToday');
  });
});
