import { describe, expect, it } from 'vitest';
import { setUpApp } from '../../support/app';
import { createUser } from '../../factories/user';
import { saveResult } from '../../factories/result';
import { makeFriends } from '../../factories/friend';
import { createRace, storeFinishedRace } from '../../factories/race';

describe('DELETE /api/user/me', () => {
  const app = setUpApp();
  const remove = (user: { auth: object }) =>
    app()
      .http()
      .delete('/api/user/me')
      .set(user.auth as never);

  it('deletes the account and everything that belongs only to it', async () => {
    const user = await createUser(app());
    const friend = await createUser(app());
    await saveResult(app(), user, { wpm: 50 });
    await makeFriends(app(), user, friend);

    const res = await remove(user).expect(200);
    expect(res.body.data).toEqual({ deleted: true });
    const db = app().prisma;
    expect(await db.user.findUnique({ where: { id: user.id } })).toBeNull();
    expect(await db.result.count({ where: { userId: user.id } })).toBe(0);
    expect(await db.userAchievement.count({ where: { userId: user.id } })).toBe(
      0,
    );
    expect(await db.notification.count({ where: { userId: user.id } })).toBe(0);
    expect(await db.userData.count({ where: { userId: user.id } })).toBe(0);
    expect(await db.friendship.count()).toBe(0);
    // The friend is untouched.
    expect(
      await db.user.findUnique({ where: { id: friend.id } }),
    ).not.toBeNull();
  });

  it('removes races they host that nobody else raced', async () => {
    const host = await createUser(app());
    await createRace(app(), host);
    await remove(host).expect(200);
    expect(await app().prisma.race.count()).toBe(0);
  });

  it("hands shared races to another racer, keeping that racer's results", async () => {
    const host = await createUser(app());
    const guest = await createUser(app());
    const race = await storeFinishedRace(app(), host, [host, guest]);
    await remove(host).expect(200);

    const kept = await app().prisma.race.findUniqueOrThrow({
      where: { id: race.id },
    });
    expect(kept).toMatchObject({ userId: guest.id, participants: [guest.id] });
    expect(
      await app().prisma.raceResult.count({ where: { userId: guest.id } }),
    ).toBe(1);
    expect(
      await app().prisma.raceResult.count({ where: { userId: host.id } }),
    ).toBe(0);
  });

  it("takes them out of other people's races and invite lists", async () => {
    const host = await createUser(app());
    const leaver = await createUser(app());
    const race = await createRace(app(), host);
    await app().prisma.race.update({
      where: { id: race.id },
      data: { participants: [host.id, leaver.id], invitedUsers: [leaver.id] },
    });
    await remove(leaver).expect(200);
    const after = await app().prisma.race.findUniqueOrThrow({
      where: { id: race.id },
    });
    expect(after.participants).toEqual([host.id]);
    expect(after.invitedUsers).toEqual([]);
  });

  it('deletes their chat messages', async () => {
    const host = await createUser(app());
    const other = await createUser(app());
    const race = await storeFinishedRace(app(), host, [host, other]);
    await app().prisma.message.createMany({
      data: [
        { content: 'mine', senderId: host.id, raceId: race.id },
        { content: 'theirs', senderId: other.id, raceId: race.id },
      ],
    });
    await remove(host).expect(200);
    const left = await app().prisma.message.findMany();
    expect(left.map(m => m.content)).toEqual(['theirs']);
  });

  it('keeps usage events for the weekly numbers, without the user', async () => {
    const user = await createUser(app());
    await app().prisma.growthEvent.create({
      data: { kind: 'race_created', userId: user.id },
    });
    await remove(user).expect(200);
    expect(
      await app().prisma.growthEvent.count({ where: { userId: null } }),
    ).toBe(1);
  });

  it('leaves the old token unusable for that account (a new request provisions a fresh one)', async () => {
    const user = await createUser(app());
    await saveResult(app(), user, { wpm: 50 });
    await remove(user).expect(200);
    const again = (
      await app().http().get('/api/user/me').set(user.auth).expect(200)
    ).body.data;
    expect(again.id).not.toBe(user.id);
    expect(again.UserData.completedTests).toBe(0);
  });

  it('requires signing in', async () => {
    await app().http().delete('/api/user/me').expect(401);
  });
});
