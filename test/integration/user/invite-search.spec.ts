import { describe, expect, it } from 'vitest';
import { setUpApp } from '../../support/app';
import { createUser } from '../../factories/user';
import { makeFriends, sendFriendRequest } from '../../factories/friend';

/** Who you can invite to a race: your friends, or an exact @username. */
describe('GET /api/user/invite-search', () => {
  const app = setUpApp();
  const search = async (user: { auth: object }, q: string, limit?: number) =>
    (
      await app()
        .http()
        .get('/api/user/invite-search')
        .query(limit ? { q, limit } : { q })
        .set(user.auth as never)
        .expect(200)
    ).body.data;

  it('lists friends whose handle or name starts with the query, sorted', async () => {
    const me = await createUser(app());
    const zed = await createUser(app(), { name: 'Zed', username: 'ryder_zed' });
    const ruth = await createUser(app(), {
      name: 'Ruth',
      username: 'ruth_racer',
    });
    const other = await createUser(app(), {
      name: 'Other',
      username: 'other_one',
    });
    for (const f of [zed, ruth, other]) await makeFriends(app(), me, f);

    const result = await search(me, 'r');
    expect(result.friends.map((f: { username: string }) => f.username)).toEqual(
      ['ruth_racer', 'ryder_zed'],
    );
    expect(result.friends[0]).toEqual({
      id: ruth.id,
      username: 'ruth_racer',
      displayName: 'Ruth',
      avatar: '',
    });
  });

  it('matches display names too, ignoring case', async () => {
    const me = await createUser(app());
    const friend = await createUser(app(), {
      name: 'Mater',
      username: 'tow_truck',
    });
    await makeFriends(app(), me, friend);
    expect(
      (await search(me, 'MAT')).friends.map((f: { id: string }) => f.id),
    ).toEqual([friend.id]);
  });

  it('lists every friend for an empty query, up to the limit', async () => {
    const me = await createUser(app());
    for (let i = 0; i < 3; i++)
      await makeFriends(app(), me, await createUser(app()));
    expect((await search(me, '')).friends).toHaveLength(3);
    expect((await search(me, '', 2)).friends).toHaveLength(2);
  });

  it('never lists strangers by a partial handle', async () => {
    const me = await createUser(app());
    await createUser(app(), { username: 'stranger_danger' });
    expect(await search(me, 'strang')).toEqual({ friends: [], exact: null });
  });

  it('finds anyone by their exact username', async () => {
    const me = await createUser(app());
    const stranger = await createUser(app(), {
      name: 'Doc',
      username: 'doc_hudson',
    });
    expect((await search(me, '@Doc_Hudson')).exact).toMatchObject({
      id: stranger.id,
      username: 'doc_hudson',
      displayName: 'Doc',
    });
  });

  it('does not repeat a friend as the exact match', async () => {
    const me = await createUser(app());
    const friend = await createUser(app(), { username: 'best_friend' });
    await makeFriends(app(), me, friend);
    const result = await search(me, 'best_friend');
    expect(result.friends).toHaveLength(1);
    expect(result.exact).toBeNull();
  });

  it('does not count pending requests as friends', async () => {
    const me = await createUser(app());
    const pending = await createUser(app(), { username: 'pending_pal' });
    await sendFriendRequest(app(), me, pending);
    const result = await search(me, 'pending');
    expect(result.friends).toEqual([]);
  });

  it('never returns yourself or a guest', async () => {
    const me = await createUser(app(), { username: 'me_myself' });
    const guest = await createUser(app(), { guest: true, verified: false });
    expect((await search(me, 'me_myself')).exact).toBeNull();
    expect((await search(me, guest.username)).exact).toBeNull();
  });

  it('rejects a limit outside 1-50 and a query over 32 characters', async () => {
    const me = await createUser(app());
    for (const query of [
      { q: 'a', limit: 0 },
      { q: 'a', limit: 51 },
      { q: 'a'.repeat(33) },
    ]) {
      await app()
        .http()
        .get('/api/user/invite-search')
        .query(query)
        .set(me.auth)
        .expect(400);
    }
  });
});
