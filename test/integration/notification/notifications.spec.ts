import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { setUpApp } from '../../support/app';
import { waitFor } from '../../support/socket';
import { createUser as createAnyUser, TestUser } from '../../factories/user';
import { saveResult } from '../../factories/result';
import {
  notificationsOf,
  storeNotification,
  unreadCount,
} from '../../factories/notification';

describe('Notifications', () => {
  const app = setUpApp();
  // Unverified, so sign-up doesn't add a Verified badge notification.
  const createUser = (
    _app: unknown,
    options: Parameters<typeof createAnyUser>[1] = {},
  ) => createAnyUser(app(), { verified: false, ...options });

  describe('GET /api/notification', () => {
    it('lists your notifications, newest first', async () => {
      const user = await createUser(app());
      const now = Date.now();
      await storeNotification(app(), user, {
        title: 'Old',
        createdAt: new Date(now - 60_000),
      });
      await storeNotification(app(), user, {
        title: 'New',
        createdAt: new Date(now),
      });
      expect((await notificationsOf(app(), user)).map(n => n.title)).toEqual([
        'New',
        'Old',
      ]);
    });

    it('shows 25 by default, the requested number up to 100', async () => {
      const user = await createUser(app());
      for (let i = 0; i < 30; i++) await storeNotification(app(), user);
      expect(await notificationsOf(app(), user)).toHaveLength(25);
      expect(await notificationsOf(app(), user, { limit: 3 })).toHaveLength(3);
      expect(await notificationsOf(app(), user, { limit: 1000 })).toHaveLength(
        30,
      );
    });

    it("never shows anyone else's", async () => {
      const me = await createUser(app());
      await storeNotification(app(), await createUser(app()), {
        title: 'Theirs',
      });
      expect(await notificationsOf(app(), me)).toEqual([]);
    });

    it('leaves out muted groups but keeps them stored', async () => {
      const user = await createUser(app());
      await storeNotification(app(), user, {
        kind: 'badge_speed',
        title: 'Badge',
      });
      await storeNotification(app(), user, {
        kind: 'race_invite',
        title: 'Invite',
      });
      await app()
        .http()
        .patch('/api/user/me/preferences')
        .set(user.auth)
        .send({ mutedNotifications: ['progress'] });
      expect((await notificationsOf(app(), user)).map(n => n.title)).toEqual([
        'Invite',
      ]);
      expect(
        await app().prisma.notification.count({ where: { userId: user.id } }),
      ).toBe(2);
    });

    it('rejects a limit that is not a positive whole number', async () => {
      const user = await createUser(app());
      await app()
        .http()
        .get('/api/notification')
        .query({ limit: 'lots' })
        .set(user.auth)
        .expect(400);
    });
  });

  describe('unread', () => {
    it('counts unread notifications', async () => {
      const user = await createUser(app());
      await storeNotification(app(), user);
      await storeNotification(app(), user);
      expect(await unreadCount(app(), user)).toBe(2);
    });

    it('marks one as read', async () => {
      const user = await createUser(app());
      const note = await storeNotification(app(), user);
      await storeNotification(app(), user);
      await app()
        .http()
        .patch(`/api/notification/${note.id}/read`)
        .set(user.auth)
        .expect(200);
      expect(await unreadCount(app(), user)).toBe(1);
      const [read] = (await notificationsOf(app(), user)).filter(
        n => n.id === note.id,
      );
      expect(read.readAt).not.toBeNull();
    });

    it('marks all as read', async () => {
      const user = await createUser(app());
      for (let i = 0; i < 3; i++) await storeNotification(app(), user);
      await app()
        .http()
        .patch('/api/notification/read-all')
        .set(user.auth)
        .expect(200);
      expect(await unreadCount(app(), user)).toBe(0);
    });

    it("cannot mark someone else's as read", async () => {
      const owner = await createUser(app());
      const other = await createUser(app());
      const note = await storeNotification(app(), owner);
      await app()
        .http()
        .patch(`/api/notification/${note.id}/read`)
        .set(other.auth)
        .expect(200);
      expect(await unreadCount(app(), owner)).toBe(1);
    });
  });

  describe('DELETE /api/notification/:id', () => {
    it('dismisses one of yours', async () => {
      const user = await createUser(app());
      const note = await storeNotification(app(), user);
      const res = await app()
        .http()
        .delete(`/api/notification/${note.id}`)
        .set(user.auth)
        .expect(200);
      expect(res.body.data).toEqual({ dismissed: true });
      expect(await notificationsOf(app(), user)).toEqual([]);
    });

    it("leaves someone else's alone", async () => {
      const owner = await createUser(app());
      const other = await createUser(app());
      const note = await storeNotification(app(), owner);
      const res = await app()
        .http()
        .delete(`/api/notification/${note.id}`)
        .set(other.auth)
        .expect(200);
      expect(res.body.data).toEqual({ dismissed: false });
      expect(await notificationsOf(app(), owner)).toHaveLength(1);
    });

    it('rejects a bad id', async () => {
      const user = await createUser(app());
      await app()
        .http()
        .delete('/api/notification/abc')
        .set(user.auth)
        .expect(400);
      expect(
        (
          await app()
            .http()
            .delete(`/api/notification/${randomUUID()}`)
            .set(user.auth)
        ).body.data,
      ).toEqual({ dismissed: false });
    });
  });

  describe('live updates', () => {
    const connect = (user: TestUser) =>
      app().socket(user.token, '/notifications');

    it('tells a connected client when a badge is unlocked', async () => {
      const user = await createUser(app(), { verified: false });
      const socket = await connect(user);
      const changed = waitFor(socket, 'notification:changed');
      await saveResult(app(), user, { wpm: 45 });
      await changed;
    });

    it('tells the recipient of a friend request', async () => {
      const sender = await createUser(app());
      const recipient = await createUser(app(), { username: 'live_recipient' });
      const socket = await connect(recipient);
      const changed = waitFor(socket, 'notification:changed');
      await app()
        .http()
        .post('/api/friend/request')
        .set(sender.auth)
        .send({ username: 'live_recipient' });
      await changed;
    });

    it('refuses a connection without a valid token', async () => {
      await expect(app().socket('garbage', '/notifications')).rejects.toThrow();
    });
  });

  it('requires signing in', async () => {
    await app().http().get('/api/notification').expect(401);
    await app().http().get('/api/notification/unread-count').expect(401);
    await app().http().patch('/api/notification/read-all').expect(401);
  });
});
