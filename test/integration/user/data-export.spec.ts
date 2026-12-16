import { describe, expect, it } from 'vitest';
import { setUpApp } from '../../support/app';
import { createUser } from '../../factories/user';
import { saveResult } from '../../factories/result';
import { makeFriends } from '../../factories/friend';
import { storeFinishedRace } from '../../factories/race';

describe('GET /api/user/me/export', () => {
  const app = setUpApp();
  const exportOf = async (user: { auth: object }) =>
    (
      await app()
        .http()
        .get('/api/user/me/export')
        .set(user.auth as never)
        .expect(200)
    ).body.data;

  it('includes the account, profile, settings and an export time', async () => {
    const user = await createUser(app(), { name: 'Exporter' });
    const data = await exportOf(user);
    expect(data).toMatchObject({
      id: user.id,
      email: user.email,
      username: user.username,
      UserData: expect.objectContaining({ displayName: 'Exporter' }),
      Config: expect.any(Object),
    });
    expect(Date.parse(data.exportedAt)).toBeGreaterThan(Date.now() - 60_000);
  });

  it('includes practice results (oldest first), badges, key stats and notifications', async () => {
    const user = await createUser(app());
    await saveResult(app(), user, { wpm: 40 });
    await saveResult(app(), user, { wpm: 55 });
    const data = await exportOf(user);
    expect(data.Result.map((r: { wpm: number }) => r.wpm)).toEqual([40, 55]);
    expect(data.UserAchievement.length).toBeGreaterThan(0);
    expect(data.UserAchievement[0].Badge).toHaveProperty('key');
    expect(data.Notification.length).toBeGreaterThan(0);
    expect(Array.isArray(data.KeyStats)).toBe(true);
    expect(Array.isArray(data.BigramStats)).toBe(true);
    expect(Array.isArray(data.LessonProgress)).toBe(true);
  });

  it('includes races, race results, chat and friendships in both directions', async () => {
    const user = await createUser(app());
    const friend = await createUser(app(), { username: 'export_pal' });
    await makeFriends(app(), user, friend);
    const race = await storeFinishedRace(app(), user, [user, friend], {
      name: 'Export Cup',
    });
    await app().prisma.message.create({
      data: { content: 'gg wp', senderId: user.id, raceId: race.id },
    });
    const data = await exportOf(user);
    expect(data.Race.map((r: { name: string }) => r.name)).toEqual([
      'Export Cup',
    ]);
    expect(data.RaceResult[0].race).toMatchObject({ name: 'Export Cup' });
    expect(data.chatMessages).toEqual([
      expect.objectContaining({ content: 'gg wp', raceId: race.id }),
    ]);
    expect(data.FriendRequestsSent[0].addressee.username).toBe('export_pal');
    const theirs = await exportOf(friend);
    expect(theirs.FriendRequestsReceived[0].requester.username).toBe(
      user.username,
    );
  });

  it('includes extension results and linked browsers, but never their tokens', async () => {
    const user = await createUser(app());
    const token = (
      await app().http().post('/api/extension/links').set(user.auth).expect(201)
    ).body.data.token;
    await app()
      .http()
      .post('/api/extension/results')
      .set('Authorization', `Bearer ${token}`)
      .send({
        results: [
          {
            id: 'export-1',
            at: new Date().toISOString(),
            source: 'page',
            wpm: 70,
            rawWpm: 72,
            accuracy: 98,
            durationMs: 30_000,
            chars: 180,
            mistakes: 3,
          },
        ],
      })
      .expect(200);
    const data = await exportOf(user);
    expect(data.ExtensionResults).toEqual([
      expect.objectContaining({ clientId: 'export-1', wpm: 70 }),
    ]);
    expect(data.ExtensionLinks).toEqual([
      { createdAt: expect.any(String), lastUsedAt: expect.any(String) },
    ]);
    expect(JSON.stringify(data)).not.toContain('tokenHash');
  });

  it("never includes secrets or other people's chat", async () => {
    const user = await createUser(app());
    const other = await createUser(app());
    const race = await storeFinishedRace(app(), user, [user, other]);
    await app().prisma.message.create({
      data: { content: 'not yours', senderId: other.id, raceId: race.id },
    });
    const data = await exportOf(user);
    for (const key of ['passwordHash', 'betterAuthSubject', 'googleId']) {
      expect(data).not.toHaveProperty(key);
    }
    expect(JSON.stringify(data)).not.toContain('not yours');
  });

  it('requires signing in', async () => {
    await app().http().get('/api/user/me/export').expect(401);
  });
});
