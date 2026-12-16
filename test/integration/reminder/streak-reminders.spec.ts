import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MailService } from '../../../src/mail/mail.service';
import { ReminderService } from '../../../src/reminder/reminder.service';
import { notificationsOf } from '../../factories/notification';
import { createUser, TestUser } from '../../factories/user';
import { setUpApp } from '../../support/app';

const NOW = new Date('2026-12-16T18:30:00.000Z');
const day = (offset: number) =>
  new Date(NOW.getTime() + offset * 86_400_000).toISOString().slice(0, 10);

describe('Daily streak reminders', () => {
  const sent: { to: string; subject: string; text: string; html: string }[] =
    [];
  const mail = {
    enabled: true,
    send: vi.fn(async (m: (typeof sent)[number]) => {
      sent.push(m);
    }),
  };
  const app = setUpApp({
    override: b => b.overrideProvider(MailService).useValue(mail),
  });
  const reminders = async (user: TestUser) =>
    (await notificationsOf(app(), user)).filter(
      n => n.kind === 'daily_reminder',
    );
  const run = (now = NOW) => app().get(ReminderService).runDue(now);
  const played = (user: TestUser, ...offsets: number[]) =>
    app().prisma.dailyPlay.createMany({
      data: offsets.map(o => ({ userId: user.id, date: day(o) })),
    });

  beforeEach(() => {
    sent.length = 0;
    mail.send.mockClear();
  });

  it('reminds someone whose streak ends tonight, on the site and by email', async () => {
    const user = await createUser(app(), { name: 'Mia' });
    await played(user, -3, -2, -1);

    expect(await run()).toBe(1);

    const [note] = await reminders(user);
    expect(note).toMatchObject({
      kind: 'daily_reminder',
      type: 'ALERT',
      title: 'Your 3-day streak ends tonight',
      targetUrl: '/typing/practice?kind=daily',
    });
    expect(sent).toHaveLength(1);
    expect(sent[0].to).toBe(user.email);
    expect(sent[0].subject).toBe('Your 3-day Keys streak ends tonight');
    expect(sent[0].text).toContain('Hi Mia,');
    expect(sent[0].text).toContain('about 6 hours');
    expect(sent[0].text).toContain('/typing/practice?kind=daily');
    expect(sent[0].text).toContain('/settings#notifications');
  });

  it('waits until the reminder hour', async () => {
    const user = await createUser(app());
    await played(user, -1);
    expect(await run(new Date('2026-12-16T17:59:00.000Z'))).toBe(0);
    expect(await reminders(user)).toHaveLength(0);
    expect(await run()).toBe(1);
  });

  it('leaves out anyone who already played today or whose streak is already over', async () => {
    const done = await createUser(app());
    await played(done, -1, 0);
    const lapsed = await createUser(app());
    await played(lapsed, -3, -2);
    const never = await createUser(app());

    expect(await run()).toBe(0);
    for (const user of [done, lapsed, never])
      expect(await reminders(user)).toHaveLength(0);
    expect(sent).toHaveLength(0);
  });

  it('never reminds guests', async () => {
    const guest = await createUser(app(), { guest: true });
    await played(guest, -1);
    expect(await run()).toBe(0);
  });

  it('reminds once a day, however often it runs', async () => {
    const user = await createUser(app());
    await played(user, -1);
    expect(await run()).toBe(1);
    expect(await run(new Date('2026-12-16T22:00:00.000Z'))).toBe(0);
    expect(await reminders(user)).toHaveLength(1);

    // Played today, missed nothing: tomorrow's reminder is a new one.
    await played(user, 0);
    const tomorrow = new Date(NOW.getTime() + 86_400_000);
    expect(await run(tomorrow)).toBe(1);
    const [latest] = await reminders(user);
    expect(latest.title).toBe('Your 2-day streak ends tonight');
  });

  it('does nothing for people who turned reminders off', async () => {
    const user = await createUser(app());
    await played(user, -1);
    await app()
      .http()
      .patch('/api/user/me/preferences')
      .set(user.auth)
      .send({ mutedNotifications: ['reminders'] })
      .expect(200);
    expect(await run()).toBe(0);
    expect(sent).toHaveLength(0);
  });

  it('skips the email for an unverified address', async () => {
    const user = await createUser(app(), { verified: false });
    await played(user, -1);
    expect(await run()).toBe(1);
    expect(await reminders(user)).toHaveLength(1);
    expect(sent).toHaveLength(0);
  });

  it('a failed email still leaves the notification and reaches everyone else', async () => {
    const first = await createUser(app());
    const second = await createUser(app());
    await played(first, -1);
    await played(second, -1);
    mail.send.mockRejectedValueOnce(new Error('SMTP down'));

    expect(await run()).toBe(2);
    expect(await reminders(first)).toHaveLength(1);
    expect(await reminders(second)).toHaveLength(1);
    expect(mail.send).toHaveBeenCalledTimes(2);
  });

  it('two runs at once send one reminder', async () => {
    const user = await createUser(app());
    await played(user, -1);
    const service = app().get(ReminderService);
    const counts = await Promise.all([
      service.runDue(NOW),
      service.runDue(NOW),
    ]);
    expect(counts.reduce((a, b) => a + b, 0)).toBe(1);
    expect(await reminders(user)).toHaveLength(1);
  });
});
