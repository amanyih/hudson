import { describe, expect, it } from 'vitest';
import { setUpApp } from '../../support/app';
import { createUser } from '../../factories/user';
import { saveResult } from '../../factories/result';

describe('PATCH /api/user/me/preferences', () => {
  const app = setUpApp();
  const update = (user: { auth: object }, body: object) =>
    app()
      .http()
      .patch('/api/user/me/preferences')
      .set(user.auth as never)
      .send(body);
  const unread = async (user: { auth: object }) =>
    (
      await app()
        .http()
        .get('/api/notification/unread-count')
        .set(user.auth as never)
    ).body.data.count;

  it('saves muted notification groups and returns the preferences', async () => {
    const user = await createUser(app());
    const res = await update(user, {
      mutedNotifications: ['progress', 'friends'],
    }).expect(200);
    expect(res.body.data).toEqual({
      mutedNotifications: ['progress', 'friends'],
      allowGhost: true,
      tourDoneAt: null,
    });
  });

  it('drops duplicate groups', async () => {
    const user = await createUser(app());
    const res = await update(user, {
      mutedNotifications: ['progress', 'progress'],
    });
    expect(res.body.data.mutedNotifications).toEqual(['progress']);
  });

  it('replaces the whole list each time (an empty list unmutes everything)', async () => {
    const user = await createUser(app());
    await update(user, { mutedNotifications: ['progress'] });
    const res = await update(user, { mutedNotifications: [] });
    expect(res.body.data.mutedNotifications).toEqual([]);
  });

  it('hides notifications in muted groups from the unread count', async () => {
    const user = await createUser(app());
    await saveResult(app(), user, { wpm: 45 });
    expect(await unread(user)).toBeGreaterThan(0);
    await update(user, { mutedNotifications: ['progress'] });
    expect(await unread(user)).toBe(0);
  });

  it('rejects unknown groups', async () => {
    const user = await createUser(app());
    await update(user, { mutedNotifications: ['everything'] }).expect(400);
  });

  it('turns ghost runs off and on', async () => {
    const user = await createUser(app());
    expect(
      (await update(user, { allowGhost: false })).body.data.allowGhost,
    ).toBe(false);
    expect(
      (await update(user, { allowGhost: true })).body.data.allowGhost,
    ).toBe(true);
  });

  it('records when the walkthrough is done, and clears it to show it again', async () => {
    const user = await createUser(app());
    const done = (await update(user, { tourDone: true })).body.data.tourDoneAt;
    expect(Date.parse(done)).toBeGreaterThan(Date.now() - 60_000);
    expect(
      (await update(user, { tourDone: false })).body.data.tourDoneAt,
    ).toBeNull();
  });

  it('leaves fields that are not sent unchanged', async () => {
    const user = await createUser(app());
    await update(user, { allowGhost: false, mutedNotifications: ['invites'] });
    const res = await update(user, { tourDone: true });
    expect(res.body.data).toMatchObject({
      allowGhost: false,
      mutedNotifications: ['invites'],
    });
  });

  it('rejects fields it does not know', async () => {
    const user = await createUser(app());
    await update(user, { isPremium: true }).expect(400);
  });

  it('requires signing in', async () => {
    await app()
      .http()
      .patch('/api/user/me/preferences')
      .send({ allowGhost: false })
      .expect(401);
  });
});
