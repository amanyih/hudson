import {
  Injectable,
  Logger,
  OnApplicationBootstrap,
  OnModuleDestroy,
} from '@nestjs/common';
import { NotificationType } from '@prisma/client';
import { dailyStreak } from '../daily/streak';
import { brandedEmail, greeting } from '../mail/email-template';
import { MailService } from '../mail/mail.service';
import { siteUrl } from '../mail/site-url';
import { NotificationService } from '../notification/notification.service';
import { PrismaService } from '../prisma/prisma.service';

const DAY_MS = 24 * 60 * 60 * 1000;
const CHECK_EVERY_MS = 5 * 60 * 1000;
const BATCH = 200;
export const DAILY_PLAY_PATH = '/typing/practice?kind=daily';

const isoDay = (d: Date) => d.toISOString().slice(0, 10);

/** The hour (UTC) reminders go out; streaks end at midnight UTC. */
export const reminderHour = () => {
  const hour = Number(process.env.STREAK_REMINDER_HOUR ?? 18);
  return Number.isInteger(hour) && hour >= 0 && hour <= 23 ? hour : 18;
};

export function reminderEmail(
  user: { name?: string | null },
  streak: number,
  hoursLeft: number,
) {
  const site = siteUrl();
  const left =
    hoursLeft <= 1 ? 'less than an hour' : `about ${hoursLeft} hours`;
  return {
    subject: `Your ${streak}-day Keys streak ends tonight`,
    ...brandedEmail({
      preheader: `One daily challenge keeps your ${streak}-day streak going.`,
      heading: `Keep your ${streak}-day streak`,
      paragraphs: [
        greeting(user.name),
        `You've played the daily challenge ${streak} ${streak === 1 ? 'day' : 'days'} in a row. Today's is still waiting, and the day ends in ${left} (midnight UTC).`,
        'It takes under a minute: the same text for everyone, and your first try is ranked.',
      ],
      button: { label: "Play today's daily", url: `${site}${DAILY_PLAY_PATH}` },
      reason:
        'You got this email because you have a daily challenge streak on Keys.',
      manage: {
        label: 'Turn off streak reminders',
        url: `${site}/settings#notifications`,
      },
    }),
  };
}

/**
 * Once a day, a few hours before midnight UTC, reminds everyone whose daily
 * streak ends tonight (played yesterday, not yet today): a notification on
 * the site and, with a verified address, an email. Turning off the
 * "reminders" notification group stops both. Each user is claimed with an
 * atomic update first, so a restart or a second instance never sends twice.
 */
@Injectable()
export class ReminderService
  implements OnApplicationBootstrap, OnModuleDestroy
{
  private readonly logger = new Logger(ReminderService.name);
  private ticker?: NodeJS.Timeout;
  private running = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationService,
    private readonly mail: MailService,
  ) {}

  onApplicationBootstrap() {
    // Tests call runDue() themselves with a fixed clock.
    if (process.env.NODE_ENV === 'test') return;
    const tick = () => {
      this.runDue().catch(error =>
        this.logger.error(`streak reminders failed: ${String(error)}`),
      );
    };
    this.ticker = setInterval(tick, CHECK_EVERY_MS);
    this.ticker.unref();
    tick();
  }

  onModuleDestroy() {
    if (this.ticker) clearInterval(this.ticker);
  }

  /** Sends today's reminders if it's past the hour; returns how many. */
  async runDue(now = new Date()): Promise<number> {
    if (now.getUTCHours() < reminderHour() || this.running) return 0;
    this.running = true;
    try {
      return await this.sendAll(now);
    } finally {
      this.running = false;
    }
  }

  private async sendAll(now: Date) {
    const today = isoDay(now);
    const yesterday = isoDay(new Date(now.getTime() - DAY_MS));
    const midnight = Date.parse(`${today}T00:00:00.000Z`) + DAY_MS;
    const hoursLeft = Math.max(
      1,
      Math.round((midnight - now.getTime()) / 3_600_000),
    );
    let sent = 0;
    for (;;) {
      const due = await this.prisma.user.findMany({
        where: {
          isGuest: false,
          NOT: { mutedNotifications: { has: 'reminders' } },
          OR: [
            { streakRemindedOn: null },
            { streakRemindedOn: { not: today } },
          ],
          DailyPlays: { some: { date: yesterday } },
          AND: [{ DailyPlays: { none: { date: today } } }],
        },
        select: {
          id: true,
          email: true,
          verified: true,
          UserData: { select: { displayName: true } },
        },
        take: BATCH,
      });
      if (!due.length) break;
      for (const user of due) {
        if (await this.remind(user, today, hoursLeft)) sent++;
      }
      if (due.length < BATCH) break;
    }
    if (sent) this.logger.log(`streak reminders sent: ${sent}`);
    return sent;
  }

  private async remind(
    user: {
      id: string;
      email: string;
      verified: boolean;
      UserData: { displayName: string } | null;
    },
    today: string,
    hoursLeft: number,
  ) {
    const { count } = await this.prisma.user.updateMany({
      where: {
        id: user.id,
        OR: [{ streakRemindedOn: null }, { streakRemindedOn: { not: today } }],
      },
      data: { streakRemindedOn: today },
    });
    if (!count) return false;

    const plays = await this.prisma.dailyPlay.findMany({
      where: { userId: user.id },
      select: { date: true },
      orderBy: { date: 'desc' },
      take: 400,
    });
    const streak = dailyStreak(
      plays.map(p => p.date),
      today,
    ).current;
    if (streak < 1) return false;

    await this.notifications.create({
      userId: user.id,
      kind: 'daily_reminder',
      type: NotificationType.ALERT,
      title: `Your ${streak}-day streak ends tonight`,
      description:
        "Play today's daily challenge before midnight UTC to keep it.",
      targetUrl: DAILY_PLAY_PATH,
    });

    if (user.verified) {
      try {
        await this.mail.send({
          to: user.email,
          ...reminderEmail(
            { name: user.UserData?.displayName },
            streak,
            hoursLeft,
          ),
        });
      } catch (error) {
        this.logger.warn(`streak reminder email failed: ${String(error)}`);
      }
    }
    return true;
  }
}
