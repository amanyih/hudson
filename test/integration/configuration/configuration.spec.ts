import { describe, expect, it } from 'vitest';
import { setUpApp } from '../../support/app';
import { createUser, TestUser } from '../../factories/user';

const DEFAULTS = { theme: 'SYSTEM', words: 25, time: 30, mode: 'TIME' };

/** Practice defaults kept on the account (the test it opens with). */
describe('Configuration', () => {
  const app = setUpApp();
  const get = async (user: TestUser) =>
    (await app().http().get('/api/configuration/me').set(user.auth).expect(200))
      .body.data;
  const update = (user: TestUser, body: object) =>
    app().http().patch('/api/configuration/me').set(user.auth).send(body);

  it('starts with the defaults', async () => {
    expect(await get(await createUser(app()))).toMatchObject(DEFAULTS);
  });

  it('saves only what is sent', async () => {
    const user = await createUser(app());
    await update(user, { mode: 'WORDS', words: 50 }).expect(200);
    await update(user, { theme: 'DARK' }).expect(200);
    expect(await get(user)).toMatchObject({
      theme: 'DARK',
      mode: 'WORDS',
      words: 50,
      time: 30,
    });
  });

  it('accepts custom lengths within range', async () => {
    const user = await createUser(app());
    await update(user, { time: 3600, words: 1000 }).expect(200);
    await update(user, { time: 5, words: 5 }).expect(200);
  });

  it.each([
    ['an unknown theme', { theme: 'NEON' }],
    ['an unknown mode', { mode: 'ZEN' }],
    ['a time over an hour', { time: 3601 }],
    ['too few words', { words: 4 }],
    ['a fractional time', { time: 30.5 }],
    ['an unknown field', { font: 'mono' }],
  ])('rejects %s', async (_, body) => {
    await update(await createUser(app()), body).expect(400);
  });

  it('resets to the defaults', async () => {
    const user = await createUser(app());
    await update(user, { mode: 'WORDS', words: 100, theme: 'LIGHT' });
    const reset = (
      await app()
        .http()
        .delete('/api/configuration/me')
        .set(user.auth)
        .expect(200)
    ).body.data;
    expect(reset).toMatchObject(DEFAULTS);
    expect(await get(user)).toMatchObject(DEFAULTS);
  });

  it("is each user's own", async () => {
    const a = await createUser(app());
    const b = await createUser(app());
    await update(a, { mode: 'WORDS' });
    expect((await get(b)).mode).toBe('TIME');
  });

  it('creates the settings if an old account has none', async () => {
    const user = await createUser(app());
    await app().prisma.config.delete({ where: { userId: user.id } });
    expect(await get(user)).toMatchObject(DEFAULTS);
  });

  it('requires signing in', async () => {
    await app().http().get('/api/configuration/me').expect(401);
    await app()
      .http()
      .patch('/api/configuration/me')
      .send({ mode: 'WORDS' })
      .expect(401);
    await app().http().delete('/api/configuration/me').expect(401);
  });
});
