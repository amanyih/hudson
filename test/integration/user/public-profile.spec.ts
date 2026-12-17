import { describe, expect, it } from 'vitest';
import { setUpApp } from '../../support/app';
import { createUser, setUsername } from '../../factories/user';
import { saveResult } from '../../factories/result';

describe('GET /api/user/:handle (public profile)', () => {
  const app = setUpApp();
  const profile = (handle: string) =>
    app()
      .http()
      .get(`/api/user/${encodeURIComponent(handle)}`);

  it('is public: no sign-in needed', async () => {
    const user = await createUser(app(), { username: 'sally_carrera' });
    await profile('sally_carrera').expect(200);
    expect(user.username).toBe('sally_carrera');
  });

  it.each(['by id', 'by username', 'with an @ and capitals'])(
    'finds the profile %s',
    async how => {
      const user = await createUser(app(), {
        name: 'Sally',
        username: 'sally_carrera',
      });
      const handle =
        how === 'by id'
          ? user.id
          : how === 'by username'
            ? 'sally_carrera'
            : '@Sally_Carrera';
      const body = (await profile(handle).expect(200)).body.data;
      expect(body).toMatchObject({ id: user.id, username: 'sally_carrera' });
      expect(body.UserData.displayName).toBe('Sally');
    },
  );

  it('shows the headline numbers and badges', async () => {
    const user = await createUser(app(), { username: 'fast_typist' });
    await saveResult(app(), user, { wpm: 72 });
    const body = (await profile('fast_typist')).body.data;
    expect(body.UserData).toMatchObject({
      personalBest: 72,
      completedTests: 1,
      xp: expect.any(Number),
    });
    expect(
      body.UserAchievement.map((a: { Badge: { key: string } }) => a.Badge.key),
    ).toContain('practice_70_wpm');
  });

  it('shows the race rating, as the rating board does', async () => {
    const user = await createUser(app(), { username: 'quick_racer' });
    await app().prisma.user.update({
      where: { id: user.id },
      data: { raceRating: 1234, ratedRaces: 7, peakRating: 1250 },
    });
    const body = (await profile('quick_racer')).body.data;
    expect(body).toMatchObject({
      raceRating: 1234,
      ratedRaces: 7,
      peakRating: 1250,
    });
  });

  it('never reveals the email or private account settings', async () => {
    await createUser(app(), {
      email: 'secret@example.test',
      username: 'quiet_racer',
    });
    const body = (await profile('quiet_racer')).body.data;
    expect(JSON.stringify(body)).not.toContain('secret@example.test');
    for (const key of [
      'email',
      'mutedNotifications',
      'twoFactor',
      'Config',
      'isGuest',
    ]) {
      expect(body).not.toHaveProperty(key);
    }
  });

  it('hides guest accounts', async () => {
    const guest = await createUser(app(), { guest: true, verified: false });
    await profile(guest.id).expect(404);
    await profile(guest.username).expect(404);
  });

  it('returns 404 for someone who does not exist', async () => {
    await profile('nobody_here').expect(404);
    await profile('00000000-0000-4000-8000-000000000000').expect(404);
  });

  it('follows a username change', async () => {
    const user = await createUser(app(), { username: 'old_handle' });
    await setUsername(app(), user, 'new_handle');
    await profile('old_handle').expect(404);
    await profile('new_handle').expect(200);
  });
});
