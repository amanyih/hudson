import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { setUpApp } from '../../support/app';
import { createUser } from '../../factories/user';
import { saveResult, saveResults } from '../../factories/result';

describe('Sharing a result', () => {
  const app = setUpApp();
  const share = (user: { auth: object }, id: string) =>
    app()
      .http()
      .post(`/api/result/${id}/share`)
      .set(user.auth as never);
  const view = (id: string) => app().http().get(`/api/result/${id}/public`);

  describe('POST /api/result/:id/share', () => {
    it('makes one of your results viewable by link', async () => {
      const user = await createUser(app());
      const saved = await saveResult(app(), user);
      const res = await share(user, saved.id).expect(201);
      expect(res.body.data).toEqual({ id: saved.id, shared: true });
      await view(saved.id).expect(200);
    });

    it("cannot share someone else's result", async () => {
      const owner = await createUser(app());
      const other = await createUser(app());
      const saved = await saveResult(app(), owner);
      await share(other, saved.id).expect(404);
      await view(saved.id).expect(404);
    });

    it('requires signing in', async () => {
      await app().http().post(`/api/result/${randomUUID()}/share`).expect(401);
    });
  });

  describe('GET /api/result/:id/public', () => {
    it('is not found until the result is shared', async () => {
      const user = await createUser(app());
      const saved = await saveResult(app(), user);
      await view(saved.id).expect(404);
    });

    it('shows the result and who typed it, by public name only', async () => {
      const user = await createUser(app(), {
        name: 'Sally',
        username: 'sally_shares',
        email: 'sally@example.test',
      });
      const saved = await saveResult(app(), user, { wpm: 72 });
      await share(user, saved.id);
      const shown = (await view(saved.id).expect(200)).body.data;
      expect(shown).toMatchObject({
        id: saved.id,
        wpm: 72,
        shared: true,
        daily: null,
        best: true,
      });
      expect(shown.by).toEqual({
        displayName: 'Sally',
        username: 'sally_shares',
        avatar: '',
        guest: false,
      });
      expect(shown).not.toHaveProperty('userId');
      expect(shown).not.toHaveProperty('attemptId');
      expect(JSON.stringify(shown)).not.toContain('sally@example.test');
    });

    it('says whether it is still their best for that test', async () => {
      const user = await createUser(app());
      const [slow, fast] = await saveResults(app(), user, [50, 70]);
      await share(user, slow.id);
      await share(user, fast.id);
      expect((await view(slow.id)).body.data.best).toBe(false);
      expect((await view(fast.id)).body.data.best).toBe(true);
    });

    it('shows a guest as a guest, without a username', async () => {
      const guest = await createUser(app(), {
        guest: true,
        verified: false,
        name: 'Guest 7',
      });
      const saved = await saveResult(app(), guest, { shared: true });
      const shown = (await view(saved.id).expect(200)).body.data;
      expect(shown.by).toMatchObject({
        guest: true,
        username: null,
        displayName: 'Guest 7',
      });
    });

    it('is public: no sign-in needed', async () => {
      const user = await createUser(app());
      const saved = await saveResult(app(), user, { shared: true });
      await view(saved.id).expect(200);
    });

    it('answers 404 for an unknown result and 400 for a bad id', async () => {
      await view(randomUUID()).expect(404);
      await view('abc').expect(400);
    });
  });
});
