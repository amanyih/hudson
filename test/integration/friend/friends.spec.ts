import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { setUpApp } from '../../support/app';
import { createUser, earnedBadges, TestUser } from '../../factories/user';
import { makeFriends, sendFriendRequest } from '../../factories/friend';
import { notificationsOf } from '../../factories/notification';

describe('Friends', () => {
  const app = setUpApp();
  const list = async (user: TestUser) =>
    (await app().http().get('/api/friend').set(user.auth).expect(200)).body
      .data;
  const request = (from: TestUser, username: string) =>
    app().http().post('/api/friend/request').set(from.auth).send({ username });
  const relationship = async (user: TestUser, other: { id: string }) =>
    (
      await app()
        .http()
        .get(`/api/friend/with/${other.id}`)
        .set(user.auth)
        .expect(200)
    ).body.data;

  describe('POST /api/friend/request', () => {
    it('sends a request by username and notifies them', async () => {
      const sally = await createUser(app(), {
        name: 'Sally',
        username: 'sally_c',
      });
      const mater = await createUser(app(), {
        name: 'Mater',
        username: 'tow_mater',
      });
      const res = await request(mater, '@Sally_C').expect(201);
      expect(res.body.data).toEqual({
        status: 'outgoing',
        friendshipId: expect.any(String),
      });
      const [note] = await notificationsOf(app(), sally);
      expect(note).toMatchObject({
        kind: 'friend_request',
        title: 'Friend request',
        description: 'Mater (@tow_mater) wants to be friends.',
        targetUrl: '/u/tow_mater',
        action: { type: 'friend_request', state: 'pending' },
      });
    });

    it('accepts instead when they already asked you', async () => {
      const a = await createUser(app(), { username: 'first_asker' });
      const b = await createUser(app(), { username: 'second_one' });
      const id = await sendFriendRequest(app(), a, b);
      const res = await request(b, 'first_asker').expect(201);
      expect(res.body.data).toEqual({ status: 'friends', friendshipId: id });
    });

    it('does not duplicate a request already sent', async () => {
      const a = await createUser(app());
      const b = await createUser(app(), { username: 'only_once' });
      const id = await sendFriendRequest(app(), a, b);
      expect((await request(a, 'only_once').expect(201)).body.data).toEqual({
        status: 'outgoing',
        friendshipId: id,
      });
      expect(await app().prisma.friendship.count()).toBe(1);
    });

    it('says you are already friends', async () => {
      const a = await createUser(app());
      const b = await createUser(app(), { username: 'old_pal' });
      const id = await makeFriends(app(), a, b);
      expect((await request(a, 'old_pal').expect(201)).body.data).toEqual({
        status: 'friends',
        friendshipId: id,
      });
    });

    it('cannot befriend yourself', async () => {
      const me = await createUser(app(), { username: 'lonely_one' });
      const res = await request(me, 'lonely_one').expect(400);
      expect(res.body.message).toMatch(/yourself/);
    });

    it('answers 404 for a username nobody has, or a guest', async () => {
      const me = await createUser(app());
      const guest = await createUser(app(), { guest: true, verified: false });
      await request(me, 'nobody_here').expect(404);
      await request(me, guest.username).expect(404);
    });

    it('is not open to guests', async () => {
      const guest = await createUser(app(), { guest: true, verified: false });
      await createUser(app(), { username: 'real_user' });
      const res = await request(guest, 'real_user').expect(403);
      expect(res.body.message).toMatch(/create an account/i);
    });

    it('rejects a username that is too short or too long', async () => {
      const me = await createUser(app());
      await request(me, 'ab').expect(400);
      await request(me, 'a'.repeat(21)).expect(400);
    });
  });

  describe('POST /api/friend/:id/accept', () => {
    it('makes you friends, tells them, and counts toward badges for both', async () => {
      const a = await createUser(app(), {
        name: 'Asker',
        username: 'the_asker',
      });
      const b = await createUser(app(), {
        name: 'Bea',
        username: 'the_accepter',
      });
      const id = await sendFriendRequest(app(), a, b);
      const res = await app()
        .http()
        .post(`/api/friend/${id}/accept`)
        .set(b.auth)
        .expect(201);
      expect(res.body.data).toEqual({ status: 'friends', friendshipId: id });
      const [note] = await notificationsOf(app(), a);
      expect(note).toMatchObject({
        kind: 'friend_accepted',
        type: 'SUCCESS',
        description: 'You and Bea (@the_accepter) are now friends.',
        targetUrl: '/u/the_accepter',
      });
      expect(await earnedBadges(app(), a)).toContain('friends_1');
      expect(await earnedBadges(app(), b)).toContain('friends_1');
    });

    it('only the person asked can accept', async () => {
      const a = await createUser(app());
      const b = await createUser(app());
      const id = await sendFriendRequest(app(), a, b);
      const res = await app()
        .http()
        .post(`/api/friend/${id}/accept`)
        .set(a.auth)
        .expect(403);
      expect(res.body.message).toMatch(/only the recipient/i);
    });

    it('hides other people’s requests as not found', async () => {
      const a = await createUser(app());
      const b = await createUser(app());
      const outsider = await createUser(app());
      const id = await sendFriendRequest(app(), a, b);
      await app()
        .http()
        .post(`/api/friend/${id}/accept`)
        .set(outsider.auth)
        .expect(404);
    });

    it('is harmless to repeat', async () => {
      const a = await createUser(app());
      const b = await createUser(app());
      const id = await makeFriends(app(), a, b);
      const res = await app()
        .http()
        .post(`/api/friend/${id}/accept`)
        .set(b.auth)
        .expect(201);
      expect(res.body.data.status).toBe('friends');
    });

    it('answers 404 for an unknown request and 400 for a bad id', async () => {
      const me = await createUser(app());
      await app()
        .http()
        .post(`/api/friend/${randomUUID()}/accept`)
        .set(me.auth)
        .expect(404);
      await app()
        .http()
        .post('/api/friend/abc/accept')
        .set(me.auth)
        .expect(400);
    });
  });

  describe('GET /api/friend', () => {
    it('lists friends and pending requests in both directions', async () => {
      const me = await createUser(app(), { name: 'Me' });
      const friend = await createUser(app(), {
        name: 'Friend',
        username: 'my_friend',
      });
      const asker = await createUser(app(), {
        name: 'Asker',
        username: 'asks_me',
      });
      const asked = await createUser(app(), {
        name: 'Asked',
        username: 'i_asked',
      });
      await makeFriends(app(), me, friend);
      await sendFriendRequest(app(), asker, me);
      await sendFriendRequest(app(), me, asked);
      const data = await list(me);
      expect(
        data.friends.map(
          (f: { user: { username: string } }) => f.user.username,
        ),
      ).toEqual(['my_friend']);
      expect(
        data.incoming.map(
          (f: { user: { username: string } }) => f.user.username,
        ),
      ).toEqual(['asks_me']);
      expect(
        data.outgoing.map(
          (f: { user: { username: string } }) => f.user.username,
        ),
      ).toEqual(['i_asked']);
      expect(data.friends[0]).toEqual({
        friendshipId: expect.any(String),
        since: expect.any(String),
        user: {
          id: friend.id,
          username: 'my_friend',
          displayName: 'Friend',
          avatar: '',
        },
      });
    });

    it('is empty for someone new', async () => {
      expect(await list(await createUser(app()))).toEqual({
        friends: [],
        incoming: [],
        outgoing: [],
      });
    });
  });

  describe('GET /api/friend/with/:userId', () => {
    it('describes the relationship from your side', async () => {
      const a = await createUser(app());
      const b = await createUser(app());
      const stranger = await createUser(app());
      expect(await relationship(a, a)).toEqual({ status: 'self' });
      expect(await relationship(a, stranger)).toEqual({ status: 'none' });
      const id = await sendFriendRequest(app(), a, b);
      expect(await relationship(a, b)).toEqual({
        status: 'outgoing',
        friendshipId: id,
      });
      expect(await relationship(b, a)).toEqual({
        status: 'incoming',
        friendshipId: id,
      });
      await app().http().post(`/api/friend/${id}/accept`).set(b.auth);
      expect(await relationship(a, b)).toEqual({
        status: 'friends',
        friendshipId: id,
      });
    });

    it('rejects an id that is not a UUID', async () => {
      const me = await createUser(app());
      await app()
        .http()
        .get('/api/friend/with/someone')
        .set(me.auth)
        .expect(400);
    });
  });

  describe('DELETE /api/friend/:id', () => {
    it('unfriends, from either side', async () => {
      const a = await createUser(app());
      const b = await createUser(app());
      const id = await makeFriends(app(), a, b);
      const res = await app()
        .http()
        .delete(`/api/friend/${id}`)
        .set(b.auth)
        .expect(200);
      expect(res.body.data).toEqual({ status: 'none' });
      expect((await list(a)).friends).toEqual([]);
    });

    it('withdraws or declines a pending request', async () => {
      const a = await createUser(app());
      const b = await createUser(app());
      const first = await sendFriendRequest(app(), a, b);
      await app().http().delete(`/api/friend/${first}`).set(a.auth).expect(200);
      const second = await sendFriendRequest(app(), a, b);
      await app()
        .http()
        .delete(`/api/friend/${second}`)
        .set(b.auth)
        .expect(200);
      expect(await app().prisma.friendship.count()).toBe(0);
    });

    it("cannot remove someone else's friendship", async () => {
      const a = await createUser(app());
      const b = await createUser(app());
      const outsider = await createUser(app());
      const id = await makeFriends(app(), a, b);
      await app()
        .http()
        .delete(`/api/friend/${id}`)
        .set(outsider.auth)
        .expect(404);
      expect(await app().prisma.friendship.count()).toBe(1);
    });
  });

  it('requires signing in', async () => {
    await app().http().get('/api/friend').expect(401);
    await app()
      .http()
      .post('/api/friend/request')
      .send({ username: 'abcde' })
      .expect(401);
  });
});
