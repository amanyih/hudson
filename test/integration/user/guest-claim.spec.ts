import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { sign } from '../../support/auth';
import { setUpApp } from '../../support/app';
import { createUser } from '../../factories/user';
import { saveResult } from '../../factories/result';
import { storeFinishedRace } from '../../factories/race';

/**
 * When a guest signs up (or signs in), the web server signs a one-off claim
 * naming the new account and the guest; the API moves the guest's racing
 * onto the account and removes the guest.
 */
describe('POST /api/user/claim-guest', () => {
  const app = setUpApp();
  const claimToken = (
    account: { sub: string; email?: string },
    guestSub: string,
  ) =>
    sign({
      sub: account.sub,
      email: account.email ?? `${account.sub}@example.test`,
      name: 'Now Real',
      emailVerified: true,
      purpose: 'claim-guest',
      claimGuest: guestSub,
    });
  const claim = async (token: string) =>
    app().http().post('/api/user/claim-guest').send({ token });

  it('moves race results, hosted races, seats, chat and notifications to the account', async () => {
    const guest = await createUser(app(), { guest: true, verified: false });
    const friend = await createUser(app());
    const account = await createUser(app());
    const race = await storeFinishedRace(app(), guest, [guest, friend]);
    await app().prisma.message.create({
      data: { content: 'hi', senderId: guest.id, raceId: race.id },
    });
    await app().prisma.notification.create({
      data: {
        userId: guest.id,
        kind: 'race_finished',
        title: 'Done',
        description: '',
      },
    });

    const res = await claim(await claimToken(account, guest.sub)).then(r => r);
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({ moved: 1 });

    const db = app().prisma;
    expect(await db.user.findUnique({ where: { id: guest.id } })).toBeNull();
    expect(await db.raceResult.count({ where: { userId: account.id } })).toBe(
      1,
    );
    const after = await db.race.findUniqueOrThrow({ where: { id: race.id } });
    expect(after.userId).toBe(account.id);
    expect(after.participants).toEqual([account.id, friend.id]);
    expect(await db.message.count({ where: { senderId: account.id } })).toBe(1);
    expect(
      await db.notification.count({ where: { userId: account.id } }),
    ).toBeGreaterThan(0);
  });

  it('moves the practice results the guest saved to share', async () => {
    const guest = await createUser(app(), { guest: true, verified: false });
    const account = await createUser(app());
    const saved = await saveResult(app(), guest, { wpm: 66, shared: true });
    await claim(await claimToken(account, guest.sub)).then(r =>
      expect(r.status).toBe(200),
    );
    const mine = (await app().http().get('/api/result/me').set(account.auth))
      .body.data;
    expect(mine.map((r: { id: string }) => r.id)).toContain(saved.id);
  });

  it("keeps the guest's avatar when the account has none", async () => {
    const guest = await createUser(app(), { guest: true, verified: false });
    await app().prisma.userData.update({
      where: { userId: guest.id },
      data: { avatar: 'preset:flo' },
    });
    const account = await createUser(app());
    await claim(await claimToken(account, guest.sub));
    const data = await app().prisma.userData.findUniqueOrThrow({
      where: { userId: account.id },
    });
    expect(data.avatar).toBe('preset:flo');
  });

  it("keeps the account's own result when both raced the same race", async () => {
    const guest = await createUser(app(), { guest: true, verified: false });
    const account = await createUser(app());
    await storeFinishedRace(app(), guest, [account, guest]);
    const res = await claim(await claimToken(account, guest.sub));
    expect(res.body.data).toEqual({ moved: 0 });
    expect(
      await app().prisma.raceResult.count({ where: { userId: account.id } }),
    ).toBe(1);
  });

  it('provisions the account if this is its first request', async () => {
    const guest = await createUser(app(), { guest: true, verified: false });
    const sub = randomUUID();
    await claim(await claimToken({ sub }, guest.sub)).then(r =>
      expect(r.status).toBe(200),
    );
    expect(
      await app().prisma.user.count({ where: { betterAuthSubject: sub } }),
    ).toBe(1);
  });

  it('does nothing for a subject that is not a guest, or an unknown one', async () => {
    const realUser = await createUser(app());
    const account = await createUser(app());
    expect(
      (await claim(await claimToken(account, realUser.sub))).body.data,
    ).toEqual({ moved: 0 });
    expect(
      (await claim(await claimToken(account, randomUUID()))).body.data,
    ).toEqual({ moved: 0 });
    expect(
      await app().prisma.user.findUnique({ where: { id: realUser.id } }),
    ).not.toBeNull();
  });

  it('is safe to repeat', async () => {
    const guest = await createUser(app(), { guest: true, verified: false });
    const account = await createUser(app());
    await storeFinishedRace(app(), guest, [guest]);
    const token = await claimToken(account, guest.sub);
    expect((await claim(token)).body.data).toEqual({ moved: 1 });
    expect((await claim(token)).body.data).toEqual({ moved: 0 });
  });

  it('rejects an ordinary sign-in token (it is not a claim)', async () => {
    const account = await createUser(app());
    await claim(account.token).then(r => expect(r.status).toBe(401));
  });

  it('rejects a claim without a guest named', async () => {
    const token = await sign({ sub: randomUUID(), purpose: 'claim-guest' });
    await claim(token).then(r => expect(r.status).toBe(401));
  });

  it('rejects a claim signed by anyone else', async () => {
    const forged = await sign(
      { sub: randomUUID(), purpose: 'claim-guest', claimGuest: randomUUID() },
      { issuer: 'https://evil.test' },
    );
    await claim(forged).then(r => expect(r.status).toBe(401));
  });

  it('rejects a body without a JWT', async () => {
    await claim('not-a-jwt').then(r => expect(r.status).toBe(400));
  });

  it('records the claim for the weekly numbers', async () => {
    const guest = await createUser(app(), { guest: true, verified: false });
    const account = await createUser(app());
    await claim(await claimToken(account, guest.sub));
    // Recorded in the background, after the response.
    await expect
      .poll(() =>
        app().prisma.growthEvent.count({
          where: { kind: 'guest_claimed', userId: account.id },
        }),
      )
      .toBe(1);
  });
});
