import { randomUUID } from 'crypto';
import { bearer, createTestContext, TestContext } from './helpers';

const practiceResult = (overrides: Record<string, unknown> = {}) => ({
  wpm: 60,
  rawWpm: 64,
  accuracy: 96,
  charactersTotal: 150,
  mode: 'TIME',
  submode: 30,
  punctuation: false,
  numbers: false,
  testLanguage: 'english',
  keySpacing: [120, 130],
  keyDuration: [],
  duration: 30_000,
  ...overrides,
});

describe('Shared results (e2e)', () => {
  let ctx: TestContext;

  beforeAll(async () => {
    ctx = await createTestContext();
  });
  beforeEach(() => ctx.reset());
  afterAll(() => ctx.close());

  it('a result is public only once its owner shares it', async () => {
    const me = await ctx.user({ name: 'Sharer' });
    const other = await ctx.user({ name: 'Other' });
    const slow = (
      await ctx
        .http()
        .post('/api/result')
        .set(bearer(me.token))
        .send(practiceResult({ wpm: 50 }))
        .expect(201)
    ).body.data;
    const fast = (
      await ctx
        .http()
        .post('/api/result')
        .set(bearer(me.token))
        .send(practiceResult({ wpm: 70 }))
        .expect(201)
    ).body.data;

    await ctx.http().get(`/api/result/${fast.id}/public`).expect(404);
    // Only the owner can share it.
    await ctx
      .http()
      .post(`/api/result/${fast.id}/share`)
      .set(bearer(other.token))
      .expect(404);
    await ctx
      .http()
      .post(`/api/result/${fast.id}/share`)
      .set(bearer(me.token))
      .expect(201);
    await ctx
      .http()
      .post(`/api/result/${slow.id}/share`)
      .set(bearer(me.token))
      .expect(201);

    const shown = (
      await ctx.http().get(`/api/result/${fast.id}/public`).expect(200)
    ).body.data;
    expect(shown).toMatchObject({
      id: fast.id,
      wpm: 70,
      best: true,
      by: { displayName: 'Sharer', guest: false },
    });
    expect(shown.userId).toBeUndefined();
    expect(shown.attemptId).toBeUndefined();
    const older = (
      await ctx.http().get(`/api/result/${slow.id}/public`).expect(200)
    ).body.data;
    expect(older.best).toBe(false);
  });

  it('guests save a result only to share it; it moves to their account', async () => {
    const guest = await ctx.user({ name: 'Guest 7', isAnonymous: true });
    await ctx
      .http()
      .post('/api/result')
      .set(bearer(guest.token))
      .send(practiceResult())
      .expect(403);
    const saved = (
      await ctx
        .http()
        .post('/api/result')
        .set(bearer(guest.token))
        .send(practiceResult({ wpm: 99, shared: true }))
        .expect(201)
    ).body.data;
    expect(saved.newBadges).toEqual([]);
    const shown = (
      await ctx.http().get(`/api/result/${saved.id}/public`).expect(200)
    ).body.data;
    expect(shown.by).toMatchObject({ guest: true, username: null });

    // Guests aren't ranked.
    const board = (
      await ctx
        .http()
        .get('/api/result/leaderboard?mode=TIME&submode=30&language=english')
        .expect(200)
    ).body.data;
    expect(board.map((r: { wpm: number }) => r.wpm)).not.toContain(99);

    // Signing up keeps it.
    const accountSub = randomUUID();
    const claim = await ctx.sign({
      sub: accountSub,
      email: `${accountSub}@example.test`,
      name: 'Now Real',
      emailVerified: true,
      purpose: 'claim-guest',
      claimGuest: guest.sub,
    });
    await ctx
      .http()
      .post('/api/user/claim-guest')
      .send({ token: claim })
      .expect(200);
    const account = await ctx.sign({
      sub: accountSub,
      email: `${accountSub}@example.test`,
      name: 'Now Real',
      emailVerified: true,
    });
    const mine = (
      await ctx.http().get('/api/result/me').set(bearer(account)).expect(200)
    ).body.data;
    expect(mine.map((r: { id: string }) => r.id)).toContain(saved.id);
  });
});
