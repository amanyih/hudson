import { describe, expect, it } from 'vitest';
import { MAX_LINKS } from '../../../src/extension/extension.service';
import { createUser, TestUser } from '../../factories/user';
import { setUpApp } from '../../support/app';

/** The browser extension, linked to an account: unranked results. */
describe('Browser extension link', () => {
  const app = setUpApp();
  const http = () => app().http();
  const link = async (user: TestUser) =>
    (await http().post('/api/extension/links').set(user.auth).expect(201)).body
      .data.token as string;
  const as = (token: string) => ({ Authorization: `Bearer ${token}` });
  const result = (overrides: Record<string, unknown> = {}) => ({
    id: `r-${Math.random().toString(36).slice(2, 12)}`,
    at: new Date().toISOString(),
    source: 'page',
    wpm: 61.5,
    rawWpm: 64,
    accuracy: 96.2,
    durationMs: 42_000,
    chars: 215,
    mistakes: 8,
    keyStats: { a: [10, 2, 1500, 8] },
    bigramStats: { th: [4, 1, 600, 3] },
    ...overrides,
  });
  const send = (token: string, results: object[]) =>
    http().post('/api/extension/results').set(as(token)).send({ results });

  describe('linking (from the site)', () => {
    it('gives a signed-in account a token that only the extension routes accept', async () => {
      const user = await createUser(app(), { name: 'Ada' });
      const token = await link(user);
      expect(token).toMatch(/^kx_[\w-]{43}$/);
      const me = await http()
        .get('/api/extension/me')
        .set(as(token))
        .expect(200);
      expect(me.body.data).toEqual({
        username: user.username,
        displayName: 'Ada',
        avatar: '',
      });
      // Not a site session.
      await http().get('/api/user/me').set(as(token)).expect(401);
    });

    it('stores only a hash of the token', async () => {
      const user = await createUser(app());
      const token = await link(user);
      const [row] = await app().prisma.extensionLink.findMany({
        where: { userId: user.id },
      });
      expect(row.tokenHash).toMatch(/^[0-9a-f]{64}$/);
      expect(row.tokenHash).not.toContain(token.slice(3));
    });

    it('guests and visitors cannot link', async () => {
      const guest = await createUser(app(), { guest: true });
      const res = await http()
        .post('/api/extension/links')
        .set(guest.auth)
        .expect(403);
      expect(res.body.message).toBe('Sign in to link the extension');
      await http().post('/api/extension/links').expect(401);
    });

    it(`keeps at most ${MAX_LINKS} browsers, dropping the oldest`, async () => {
      const user = await createUser(app());
      const first = await link(user);
      for (let i = 0; i < MAX_LINKS; i++) await link(user);
      await http().get('/api/extension/me').set(as(first)).expect(401);
      expect(
        await app().prisma.extensionLink.count({ where: { userId: user.id } }),
      ).toBe(MAX_LINKS);
    });

    it('settings show linked browsers and synced tests, and can unlink them all', async () => {
      const user = await createUser(app());
      const token = await link(user);
      await link(user);
      await send(token, [result(), result()]).expect(200);
      const summary = await http()
        .get('/api/extension/links')
        .set(user.auth)
        .expect(200);
      expect(summary.body.data).toMatchObject({ browsers: 2, results: 2 });
      expect(Date.parse(summary.body.data.lastUsedAt)).toBeGreaterThan(
        Date.now() - 60_000,
      );
      await http().delete('/api/extension/links').set(user.auth).expect(200);
      await http().get('/api/extension/me').set(as(token)).expect(401);
      expect(
        (await http().get('/api/extension/links').set(user.auth).expect(200))
          .body.data,
      ).toEqual({ browsers: 0, lastUsedAt: null, results: 2 });
    });
  });

  describe('from the extension', () => {
    it('rejects a missing, malformed or unknown token', async () => {
      for (const header of [
        undefined,
        'Bearer nope',
        'Bearer kx_unknown',
        'Basic kx_x',
      ]) {
        const req = http().get('/api/extension/me');
        const res = await (
          header ? req.set('Authorization', header) : req
        ).expect(401);
        expect(res.body.message).toBe('This browser is not linked any more');
      }
    });

    it('a browser can unlink itself', async () => {
      const user = await createUser(app());
      const token = await link(user);
      const other = await link(user);
      await http().delete('/api/extension/session').set(as(token)).expect(200);
      await http().get('/api/extension/me').set(as(token)).expect(401);
      await http().get('/api/extension/me').set(as(other)).expect(200);
    });

    it('saves results once, even when sent again, and adds their key stats', async () => {
      const user = await createUser(app());
      const token = await link(user);
      const a = result();
      const b = result({ source: 'test', label: '30s', language: 'spanish' });
      const first = await send(token, [a, a, b]).expect(200);
      expect(first.body.data).toEqual({ saved: 2, ids: [a.id, b.id] });
      const again = await send(token, [a]).expect(200);
      expect(again.body.data).toEqual({ saved: 0, ids: [a.id] });

      const keys = await http()
        .get('/api/stats/me/keys')
        .set(user.auth)
        .expect(200);
      expect(keys.body.data).toEqual([
        expect.objectContaining({ key: 'a', attempts: 10, misses: 2 }),
      ]);
      const spanish = await http()
        .get('/api/stats/me/keys?language=spanish')
        .set(user.auth)
        .expect(200);
      expect(spanish.body.data[0]).toMatchObject({ key: 'a', attempts: 10 });
      const saved = await app().prisma.extensionResult.findUnique({
        where: { userId_clientId: { userId: user.id, clientId: b.id } },
      });
      expect(saved).toMatchObject({
        source: 'test',
        label: '30s',
        language: 'spanish',
        wpm: 61.5,
        accuracy: 96.2,
      });
    });

    it('never counts towards bests, history or leaderboards', async () => {
      const user = await createUser(app());
      const token = await link(user);
      await send(token, [result({ wpm: 199, rawWpm: 200 })]).expect(200);
      expect(
        await app().prisma.result.count({ where: { userId: user.id } }),
      ).toBe(0);
      const data = await app().prisma.userData.findUnique({
        where: { userId: user.id },
      });
      expect(data?.completedTests ?? 0).toBe(0);
      const board = await http().get('/api/result/leaderboard').expect(200);
      expect(JSON.stringify(board.body.data)).not.toContain(user.username);
    });

    it('a result dated in the future counts as now', async () => {
      const user = await createUser(app());
      const token = await link(user);
      const r = result({ at: new Date(Date.now() + 86_400_000).toISOString() });
      await send(token, [r]).expect(200);
      const saved = await app().prisma.extensionResult.findFirstOrThrow({
        where: { userId: user.id },
      });
      expect(saved.typedAt.getTime()).toBeLessThanOrEqual(Date.now());
    });

    it('rejects bad results and more than 50 at once', async () => {
      const user = await createUser(app());
      const token = await link(user);
      await send(token, [result({ source: 'race' })]).expect(400);
      await send(token, [result({ wpm: 900 })]).expect(400);
      await send(token, [result({ id: 'x' })]).expect(400);
      await send(token, [result({ keyStats: { a: [1, 5, 0, 0] } })]).expect(
        400,
      );
      await send(
        token,
        Array.from({ length: 51 }, () => result()),
      ).expect(400);
    });

    it('a deleted account takes its links and results with it', async () => {
      const user = await createUser(app());
      const token = await link(user);
      await send(token, [result()]).expect(200);
      await app().prisma.user.delete({ where: { id: user.id } });
      await http().get('/api/extension/me').set(as(token)).expect(401);
      expect(
        await app().prisma.extensionResult.count({
          where: { userId: user.id },
        }),
      ).toBe(0);
    });
  });
});
