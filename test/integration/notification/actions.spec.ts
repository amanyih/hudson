import { describe, expect, it } from 'vitest';
import { setUpApp } from '../../support/app';
import { createUser, TestUser } from '../../factories/user';
import { sendFriendRequest } from '../../factories/friend';
import { createRace } from '../../factories/race';
import {
  notificationsOf,
  storeNotification,
  unreadCount,
} from '../../factories/notification';

/** Accepting or declining straight from a notification. */
describe('Notification actions', () => {
  const app = setUpApp();
  const act = (user: TestUser, id: string, what: 'accept' | 'decline') =>
    app().http().post(`/api/notification/${id}/${what}`).set(user.auth);
  const only = async (user: TestUser) =>
    (await notificationsOf(app(), user))[0];

  async function friendRequest() {
    const sender = await createUser(app(), { username: 'request_sender' });
    const recipient = await createUser(app());
    await sendFriendRequest(app(), sender, recipient);
    return { sender, recipient, note: await only(recipient) };
  }

  async function raceInvite() {
    const host = await createUser(app());
    const invitee = await createUser(app());
    const race = await createRace(app(), host, { name: 'Invite Cup' });
    await app()
      .http()
      .post(`/api/race/${race.id}/invite`)
      .set(host.auth)
      .send({ userIds: [invitee.id] })
      .expect(201);
    return { host, invitee, race, note: await only(invitee) };
  }

  describe('friend requests', () => {
    it('accepts, marking it read and the action done', async () => {
      const { recipient, note } = await friendRequest();
      const res = await act(recipient, note.id, 'accept').expect(200);
      expect(res.body.data).toEqual({
        state: 'accepted',
        targetUrl: '/u/request_sender',
      });
      const after = (await notificationsOf(app(), recipient)).find(
        n => n.id === note.id,
      );
      expect(after.action).toEqual({
        type: 'friend_request',
        state: 'accepted',
      });
      expect(after.readAt).not.toBeNull();
      expect(await app().prisma.friendship.findFirstOrThrow()).toMatchObject({
        status: 'ACCEPTED',
      });
    });

    it('declines, removing the request', async () => {
      const { recipient, note } = await friendRequest();
      expect(
        (await act(recipient, note.id, 'decline').expect(200)).body.data,
      ).toEqual({ state: 'declined' });
      expect(await app().prisma.friendship.count()).toBe(0);
      expect((await only(recipient)).action).toEqual({
        type: 'friend_request',
        state: 'declined',
      });
    });

    it('shows a withdrawn request as declined, and cannot accept it', async () => {
      const { sender, recipient, note } = await friendRequest();
      const id = (await app().prisma.friendship.findFirstOrThrow()).id;
      await app()
        .http()
        .delete(`/api/friend/${id}`)
        .set(sender.auth)
        .expect(200);
      expect((await only(recipient)).action.state).toBe('declined');
      const res = await act(recipient, note.id, 'accept').expect(404);
      expect(res.body.message).toMatch(/withdrawn/);
    });

    it('reflects accepting elsewhere (e.g. on the profile page)', async () => {
      const { recipient, note } = await friendRequest();
      const id = (await app().prisma.friendship.findFirstOrThrow()).id;
      await app().http().post(`/api/friend/${id}/accept`).set(recipient.auth);
      expect(
        (await notificationsOf(app(), recipient)).find(n => n.id === note.id)
          .action.state,
      ).toBe('accepted');
    });
  });

  describe('race invites', () => {
    it('joins the race from the invite', async () => {
      const { invitee, race, note } = await raceInvite();
      expect(note).toMatchObject({
        kind: 'race_invite',
        description: 'You were invited to "Invite Cup".',
        action: { type: 'race_invite', state: 'pending' },
      });
      const res = await act(invitee, note.id, 'accept').expect(200);
      expect(res.body.data).toEqual({
        state: 'joined',
        targetUrl: `/typing/race/${race.id}`,
      });
      const stored = await app().prisma.race.findUniqueOrThrow({
        where: { id: race.id },
      });
      expect(stored.participants).toContain(invitee.id);
      expect((await only(invitee)).action.state).toBe('joined');
    });

    it('declines the invite', async () => {
      const { invitee, race, note } = await raceInvite();
      await act(invitee, note.id, 'decline').expect(200);
      const stored = await app().prisma.race.findUniqueOrThrow({
        where: { id: race.id },
      });
      expect(stored.invitedUsers).not.toContain(invitee.id);
      expect((await only(invitee)).action.state).toBe('declined');
    });

    it('expires once the race has started or is gone', async () => {
      const started = await raceInvite();
      await app().prisma.race.update({
        where: { id: started.race.id },
        data: { status: 'RUNNING' },
      });
      expect((await only(started.invitee)).action.state).toBe('expired');
      const res = await act(started.invitee, started.note.id, 'accept');
      expect(res.status).toBeGreaterThanOrEqual(400);

      const gone = await raceInvite();
      await app().prisma.race.delete({ where: { id: gone.race.id } });
      expect((await only(gone.invitee)).action.state).toBe('expired');
    });
  });

  describe('any notification', () => {
    it('cannot accept or decline one without an action', async () => {
      const user = await createUser(app());
      const note = await storeNotification(app(), user, { kind: 'level_up' });
      await act(user, note.id, 'accept').expect(400);
      await act(user, note.id, 'decline').expect(400);
    });

    it('marks it read even when there is nothing to do', async () => {
      const user = await createUser(app(), { verified: false });
      const note = await storeNotification(app(), user, { kind: 'level_up' });
      await act(user, note.id, 'accept');
      expect(await unreadCount(app(), user)).toBe(0);
    });

    it("cannot act on someone else's", async () => {
      const { note } = await friendRequest();
      const outsider = await createUser(app());
      await act(outsider, note.id, 'accept').expect(404);
      await act(outsider, note.id, 'decline').expect(404);
      expect(await app().prisma.friendship.count()).toBe(1);
    });

    it('rejects a bad id', async () => {
      const user = await createUser(app());
      await act(user, 'abc', 'accept').expect(400);
    });
  });
});
