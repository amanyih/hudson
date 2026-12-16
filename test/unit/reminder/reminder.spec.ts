import { afterEach, describe, expect, it } from 'vitest';
import {
  reminderEmail,
  reminderHour,
} from '../../../src/reminder/reminder.service';

describe('reminderHour', () => {
  const saved = process.env.STREAK_REMINDER_HOUR;
  afterEach(() => {
    if (saved === undefined) delete process.env.STREAK_REMINDER_HOUR;
    else process.env.STREAK_REMINDER_HOUR = saved;
  });

  it('is 18:00 UTC by default', () => {
    delete process.env.STREAK_REMINDER_HOUR;
    expect(reminderHour()).toBe(18);
  });

  it('follows STREAK_REMINDER_HOUR, ignoring nonsense', () => {
    process.env.STREAK_REMINDER_HOUR = '20';
    expect(reminderHour()).toBe(20);
    process.env.STREAK_REMINDER_HOUR = '25';
    expect(reminderHour()).toBe(18);
    process.env.STREAK_REMINDER_HOUR = 'soon';
    expect(reminderHour()).toBe(18);
  });
});

describe('reminderEmail', () => {
  it('names the streak and the time left, with a way to turn it off', () => {
    const mail = reminderEmail({ name: 'Mia' }, 6, 5);
    expect(mail.subject).toBe('Your 6-day Keys streak ends tonight');
    expect(mail.text).toContain('Hi Mia,');
    expect(mail.text).toContain('6 days in a row');
    expect(mail.text).toContain('about 5 hours');
    expect(mail.text).toContain('Turn off streak reminders');
    expect(mail.html).toContain('Keep your 6-day streak');
  });

  it('says "less than an hour" at the end of the day and "1 day" for a new streak', () => {
    const mail = reminderEmail({ name: null }, 1, 1);
    expect(mail.text).toContain('Hi,');
    expect(mail.text).toContain('1 day in a row');
    expect(mail.text).toContain('less than an hour');
  });

  it('escapes names in the HTML', () => {
    const mail = reminderEmail({ name: '<b>Eve</b>' }, 2, 3);
    expect(mail.html).toContain('&lt;b&gt;Eve&lt;/b&gt;');
    expect(mail.html).not.toContain('<b>Eve</b>');
  });
});
