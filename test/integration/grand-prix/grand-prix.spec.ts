import { beforeEach, describe, expect, it } from 'vitest';
import { GrandPrixService } from '../../../src/grand-prix/grand-prix.service';
import { notificationsOf } from '../../factories/notification';
import { createUser, TestUser } from '../../factories/user';
import { setUpApp } from '../../support/app';

describe('Daily Grand Prix', () => {
  const app = setUpApp();
  const service = () => app().get(GrandPrixService);
  /** Puts the start `minutes` from the real clock (lobby opens 15 before). */
  const startIn = (minutes: number) => {
    const t = new Date(Date.now() + minutes * 60_000);
    service().at = { hour: t.getUTCHours(), minute: t.getUTCMinutes() };
  };
  const status = async (user?: TestUser) => {
    const req = app().http().get('/api/grand-prix');
    return (await (user ? req.set(user.auth) : req).expect(200)).body.data;
  };
  const join = (user: TestUser) =>
    app().http().post('/api/grand-prix/join').set(user.auth);
  const remind = (user: TestUser, on: boolean) =>
    app().http().post('/api/grand-prix/remind').set(user.auth).send({ on });
  const gpNotes = async (user: TestUser) =>
    (await notificationsOf(app(), user)).filter(n => n.kind === 'grand_prix');

  beforeEach(() => startIn(60));

  describe('before the lobby opens', () => {
    it('says when it starts and when the lobby opens', async () => {
      const data = await status();
      expect(data).toMatchObject({
        state: 'upcoming',
        raceId: null,
        racers: 0,
        signups: 0,
        reminded: false,
        joined: false,
        last: null,
      });
      expect(Date.parse(data.startsAt) - Date.parse(data.opensAt)).toBe(
        15 * 60_000,
      );
      expect(data.name).toMatch(/^Grand Prix · \d{1,2} \w{3}$/);
    });

    it("won't let anyone in yet", async () => {
      const user = await createUser(app());
      const res = await join(user).expect(400);
      expect(res.body.message).toMatch(
        /^The Grand Prix lobby opens at \d\d:\d\d UTC$/,
      );
    });

    it('signed-in racers can ask to be told when it opens, and change their mind', async () => {
      const user = await createUser(app());
      await remind(user, true).expect(200);
      await remind(user, true).expect(200);
      expect(await status(user)).toMatchObject({ reminded: true, signups: 1 });
      await remind(user, false).expect(200);
      expect(await status(user)).toMatchObject({ reminded: false, signups: 0 });
    });

    it('guests and visitors get no reminders', async () => {
      const guest = await createUser(app(), { guest: true });
      await remind(guest, true).expect(403);
      await app()
        .http()
        .post('/api/grand-prix/remind')
        .send({ on: true })
        .expect(401);
    });
  });

  describe('once the lobby is open', () => {
    beforeEach(() => startIn(10));

    it('the first racer opens it; everyone else joins the same race', async () => {
      const first = await createUser(app());
      const second = await createUser(app(), { guest: true });
      const a = (await join(first).expect(200)).body.data;
      const b = (await join(second).expect(200)).body.data;
      expect(b.id).toBe(a.id);
      expect(a).toMatchObject({
        status: 'WAITING',
        quick: true,
        isPublic: true,
        grandPrix: (await status()).date,
      });
      expect(a.quickStartAt).toBe((await status()).startsAt);
      expect(await status(first)).toMatchObject({
        state: 'open',
        raceId: a.id,
        racers: 2,
        joined: true,
      });
    });

    it('joining twice keeps one seat', async () => {
      const user = await createUser(app());
      await join(user).expect(200);
      await join(user).expect(200);
      expect((await status()).racers).toBe(1);
    });

    it('nobody can start, change or cancel it by hand', async () => {
      const host = await createUser(app());
      const race = (await join(host).expect(200)).body.data;
      const patch = await app()
        .http()
        .patch(`/api/race/${race.id}`)
        .set(host.auth)
        .send({ subMode: 10 })
        .expect(403);
      expect(patch.body.message).toBe('The Grand Prix runs itself');
      await app()
        .http()
        .delete(`/api/race/${race.id}`)
        .set(host.auth)
        .expect(403);
    });

    it('quick race never sends people into it', async () => {
      const racer = await createUser(app());
      const gp = (await join(racer).expect(200)).body.data;
      const other = await createUser(app());
      const quick = (
        await app()
          .http()
          .post('/api/race/quick')
          .set(other.auth)
          .send({})
          .expect(201)
      ).body.data;
      expect(quick.id).not.toBe(gp.id);
      expect(quick.grandPrix).toBeNull();
    });

    it('tells everyone who asked, once, unless reminders are off', async () => {
      // A fixed clock: 19:00 UTC start, lobby at 18:45.
      service().at = { hour: 19, minute: 0 };
      const at = (time: string) => new Date(`2026-12-17T${time}:00Z`);
      const keen = await createUser(app());
      const muted = await createUser(app());
      await service().remind(keen.id, true, at('12:00'));
      await service().remind(muted.id, true, at('12:00'));
      await app()
        .http()
        .patch('/api/user/me/preferences')
        .set(muted.auth)
        .send({ mutedNotifications: ['reminders'] })
        .expect(200);

      // Not before the lobby opens, nor after the start…
      expect(await service().notifyOpen(at('18:44'))).toBe(0);
      expect(await service().notifyOpen(at('19:00'))).toBe(0);
      // …but once in between.
      expect(await service().notifyOpen(at('18:45'))).toBe(1);
      expect(await service().notifyOpen(at('18:50'))).toBe(0);

      const [note] = await gpNotes(keen);
      expect(note).toMatchObject({
        title: 'The Grand Prix lobby is open',
        description: 'It starts at 19:00 UTC. Join now to get a seat.',
        targetUrl: '/typing/race?grandPrix=1',
      });
      expect(await gpNotes(muted)).toHaveLength(0);
    });
  });

  it('shows the last Grand Prix winner', async () => {
    const winner = await createUser(app(), { name: 'Grace' });
    const race = await app().prisma.race.create({
      data: {
        name: 'Grand Prix · 16 Dec',
        subMode: 50,
        language: 'english',
        startTime: new Date(),
        status: 'FINISHED',
        participants: [winner.id],
        userId: winner.id,
        quick: true,
        grandPrixDate: '2026-12-16',
      },
    });
    await app().prisma.raceResult.create({
      data: {
        raceId: race.id,
        userId: winner.id,
        wordsTyped: 50,
        completionTime: 30_000,
        wpm: 112,
        accuracy: 99,
        rank: 1,
        isWinner: true,
      },
    });
    expect((await status()).last).toEqual({
      raceId: race.id,
      date: '2026-12-16',
      wpm: 112,
      username: winner.username,
      displayName: 'Grace',
      avatar: '',
    });
  });
});
