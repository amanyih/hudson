import { describe, expect, it } from 'vitest';
import { setUpApp } from '../../support/app';
import { createUser, TestUser } from '../../factories/user';

/** The editable profile: display name, avatar and bio. */
describe('Profile data (/api/user-data/me)', () => {
  const app = setUpApp();
  const get = async (user: TestUser) =>
    (await app().http().get('/api/user-data/me').set(user.auth).expect(200))
      .body.data;
  const update = (user: TestUser, body: object) =>
    app().http().patch('/api/user-data/me').set(user.auth).send(body);

  it('returns the profile', async () => {
    const user = await createUser(app(), { name: 'Ramone' });
    expect(await get(user)).toMatchObject({
      userId: user.id,
      displayName: 'Ramone',
      bio: '',
    });
  });

  it('updates only the fields sent, trimming them', async () => {
    const user = await createUser(app(), { name: 'Ramone' });
    await update(user, { bio: '  Low and slow.  ' }).expect(200);
    await update(user, { displayName: ' Ramone the Painter ' }).expect(200);
    expect(await get(user)).toMatchObject({
      displayName: 'Ramone the Painter',
      bio: 'Low and slow.',
    });
  });

  it.each(['https://example.test/me.png', 'preset:flo'])(
    'accepts the avatar %s',
    async avatar => {
      const user = await createUser(app());
      expect(
        (await update(user, { avatar }).expect(200)).body.data.avatar,
      ).toBe(avatar);
    },
  );

  it.each([
    ['an http (not https) avatar', { avatar: 'http://example.test/me.png' }],
    ['an avatar that is not a URL', { avatar: 'javascript:alert(1)' }],
    ['an unknown preset format', { avatar: 'preset:Bad-Name' }],
    ['an empty display name', { displayName: '   ' }],
    ['a display name over 32 characters', { displayName: 'x'.repeat(33) }],
    ['a bio over 280 characters', { bio: 'x'.repeat(281) }],
    ['XP (not editable)', { xp: 9999 }],
    ['the personal best (not editable)', { personalBest: 300 }],
  ])('rejects %s', async (_, body) => {
    const user = await createUser(app());
    await update(user, body).expect(400);
  });

  it('shows a new display name on the public profile', async () => {
    const user = await createUser(app(), { username: 'renamed_one' });
    await update(user, { displayName: 'New Name' }).expect(200);
    const profile = (await app().http().get('/api/user/renamed_one')).body.data;
    expect(profile.UserData.displayName).toBe('New Name');
  });

  it('requires signing in', async () => {
    await app().http().get('/api/user-data/me').expect(401);
    await app()
      .http()
      .patch('/api/user-data/me')
      .send({ bio: 'x' })
      .expect(401);
  });
});
