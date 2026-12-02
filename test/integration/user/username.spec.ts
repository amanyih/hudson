import { describe, expect, it } from 'vitest';
import { setUpApp } from '../../support/app';
import { createUser } from '../../factories/user';

describe('Usernames', () => {
  const app = setUpApp();

  describe('PATCH /api/user/me/username', () => {
    const change = async (username: string) => {
      const user = await createUser(app());
      return {
        user,
        res: await app()
          .http()
          .patch('/api/user/me/username')
          .set(user.auth)
          .send({ username }),
      };
    };

    it('changes the handle', async () => {
      const { user, res } = await change('lightning_95');
      expect(res.status).toBe(200);
      expect(res.body.data).toEqual({ id: user.id, username: 'lightning_95' });
    });

    it('normalises an @ prefix, capitals and spaces', async () => {
      const { res } = await change('  @Lightning_95 ');
      expect(res.body.data.username).toBe('lightning_95');
    });

    it.each([
      ['too short', 'abcd'],
      ['too long', 'a'.repeat(21)],
      ['spaces inside', 'two words'],
      ['symbols', 'dash-name'],
      ['accents', 'josé_racer'],
    ])('rejects a handle with %s', async (_, username) => {
      const { res } = await change(username);
      expect(res.status).toBe(400);
    });

    it.each(['admin', 'support', 'mcqueen', 'settings', 'system'])(
      'rejects the reserved handle %s',
      async username => {
        const { res } = await change(username);
        expect(res.status).toBe(400);
      },
    );

    it('accepts the shortest and longest allowed handles', async () => {
      expect((await change('abcde')).res.status).toBe(200);
      expect((await change('a'.repeat(20))).res.status).toBe(200);
    });

    it('refuses a handle someone else has', async () => {
      await createUser(app(), { username: 'taken_name' });
      const { res } = await change('Taken_Name');
      expect(res.status).toBe(409);
      expect(res.body.message).toMatch(/taken/i);
    });

    it('lets you "change" to the handle you already have', async () => {
      const user = await createUser(app(), { username: 'same_name' });
      await app()
        .http()
        .patch('/api/user/me/username')
        .set(user.auth)
        .send({ username: 'same_name' })
        .expect(200);
    });

    it('requires signing in', async () => {
      await app()
        .http()
        .patch('/api/user/me/username')
        .send({ username: 'abcdef' })
        .expect(401);
    });
  });

  describe('GET /api/user/username-available', () => {
    const check = async (
      u: string,
      as?: Awaited<ReturnType<typeof createUser>>,
    ) => {
      const user = as ?? (await createUser(app()));
      return (
        await app()
          .http()
          .get('/api/user/username-available')
          .query({ u })
          .set(user.auth)
          .expect(200)
      ).body.data;
    };

    it('says a free, valid handle is available', async () => {
      expect(await check('free_handle')).toEqual({
        username: 'free_handle',
        valid: true,
        available: true,
      });
    });

    it('says a taken handle is not available', async () => {
      await createUser(app(), { username: 'taken_one' });
      expect(await check('taken_one')).toMatchObject({
        valid: true,
        available: false,
      });
    });

    it('says your own handle is available to you', async () => {
      const me = await createUser(app(), { username: 'my_own_name' });
      expect(await check('my_own_name', me)).toMatchObject({ available: true });
    });

    it('marks an invalid or reserved handle as invalid, not available', async () => {
      expect(await check('x')).toEqual({
        username: 'x',
        valid: false,
        available: false,
      });
      expect(await check('admin')).toMatchObject({
        valid: false,
        available: false,
      });
    });

    it('answers with the normalised handle', async () => {
      expect((await check('@Shiny_Car')).username).toBe('shiny_car');
    });
  });

  describe('generated handles', () => {
    it('are unique across many new accounts', async () => {
      const users = await Promise.all(
        Array.from({ length: 20 }, () => createUser(app())),
      );
      const names = users.map(u => u.username);
      expect(new Set(names).size).toBe(20);
      for (const name of names) expect(name).toMatch(/^[a-z0-9_]{5,20}$/);
    });
  });
});
