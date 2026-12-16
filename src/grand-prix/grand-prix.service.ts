import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  OnApplicationBootstrap,
  OnModuleDestroy,
} from '@nestjs/common';
import { NotificationType, RaceStatus } from '@prisma/client';
import { NotificationService } from '../notification/notification.service';
import { PrismaService } from '../prisma/prisma.service';
import { RaceService } from '../race/race.service';

const MINUTE = 60_000;
/** The lobby opens this long before the start. */
export const OPENS_BEFORE_MS = 15 * MINUTE;
/** After the start, the day's Grand Prix stays "current" this long. */
const SHOWN_AFTER_MS = 10 * MINUTE;
const CHECK_EVERY_MS = 30_000;
export const GRAND_PRIX_PATH = '/typing/race?grandPrix=1';

export type Slot = {
  date: string;
  opensAt: Date;
  startsAt: Date;
  name: string;
};

const isoDay = (d: Date) => d.toISOString().slice(0, 10);

/** Start time (UTC) from GRAND_PRIX_HOUR, default 19:00. */
export function grandPrixTime(): { hour: number; minute: number } {
  const hour = Number(process.env.GRAND_PRIX_HOUR ?? 19);
  return {
    hour: Number.isInteger(hour) && hour >= 0 && hour <= 23 ? hour : 19,
    minute: 0,
  };
}

/** The Grand Prix that's next or still on: today's until shortly after it starts. */
export function slotAt(now: Date, at = grandPrixTime()): Slot {
  for (let days = 0; ; days++) {
    const d = new Date(
      Date.UTC(
        now.getUTCFullYear(),
        now.getUTCMonth(),
        now.getUTCDate() + days,
        at.hour,
        at.minute,
      ),
    );
    if (d.getTime() + SHOWN_AFTER_MS > now.getTime()) {
      return {
        date: isoDay(d),
        startsAt: d,
        opensAt: new Date(d.getTime() - OPENS_BEFORE_MS),
        name: `Grand Prix · ${d.toLocaleDateString('en-GB', {
          day: 'numeric',
          month: 'short',
          timeZone: 'UTC',
        })}`,
      };
    }
  }
}

const hhmm = (d: Date) => d.toISOString().slice(11, 16);

/**
 * The daily Grand Prix: one public race a day at a fixed UTC time. The lobby
 * opens 15 minutes before; it starts by itself (ghosts fill a thin grid) and
 * counts for ratings like any race. Signed-in racers can ask to be told when
 * the lobby opens.
 */
@Injectable()
export class GrandPrixService
  implements OnApplicationBootstrap, OnModuleDestroy
{
  private readonly logger = new Logger(GrandPrixService.name);
  private ticker?: NodeJS.Timeout;
  /** Start time; tests move it next to the real clock. */
  at = grandPrixTime();

  constructor(
    private readonly prisma: PrismaService,
    private readonly races: RaceService,
    private readonly notifications: NotificationService,
  ) {}

  onApplicationBootstrap() {
    if (process.env.NODE_ENV === 'test') return;
    const tick = () =>
      void this.notifyOpen().catch(error =>
        this.logger.error(`Grand Prix reminders failed: ${String(error)}`),
      );
    this.ticker = setInterval(tick, CHECK_EVERY_MS);
    this.ticker.unref();
    tick();
  }

  onModuleDestroy() {
    if (this.ticker) clearInterval(this.ticker);
  }

  slot(now = new Date()) {
    return slotAt(now, this.at);
  }

  /** What the races page shows: when, who's in, and the last winner. */
  async status(userId?: string, now = new Date()) {
    const slot = this.slot(now);
    const [race, signups, mine, last] = await Promise.all([
      this.prisma.race.findUnique({ where: { grandPrixDate: slot.date } }),
      this.prisma.grandPrixSignup.count({ where: { date: slot.date } }),
      userId
        ? this.prisma.grandPrixSignup.findUnique({
            where: { date_userId: { date: slot.date, userId } },
          })
        : null,
      this.lastWinner(),
    ]);
    const state = !race
      ? now >= slot.opensAt
        ? 'open'
        : 'upcoming'
      : race.status === RaceStatus.WAITING
        ? 'open'
        : race.status === RaceStatus.FINISHED
          ? 'finished'
          : race.status === RaceStatus.CANCELLED
            ? 'cancelled'
            : 'racing';
    return {
      date: slot.date,
      name: slot.name,
      opensAt: slot.opensAt.toISOString(),
      startsAt: slot.startsAt.toISOString(),
      state,
      raceId: race?.id ?? null,
      racers: race?.participants.length ?? 0,
      signups,
      reminded: Boolean(mine),
      joined: Boolean(userId && race?.participants.includes(userId)),
      last,
    };
  }

  private async lastWinner() {
    const result = await this.prisma.raceResult.findFirst({
      where: {
        isWinner: true,
        race: { grandPrixDate: { not: null }, status: RaceStatus.FINISHED },
      },
      orderBy: { race: { grandPrixDate: 'desc' } },
      select: {
        wpm: true,
        race: { select: { id: true, grandPrixDate: true } },
        participant: {
          select: {
            username: true,
            UserData: { select: { displayName: true, avatar: true } },
          },
        },
      },
    });
    if (!result) return null;
    return {
      raceId: result.race.id,
      date: result.race.grandPrixDate,
      wpm: result.wpm,
      username: result.participant.username,
      displayName:
        result.participant.UserData?.displayName || result.participant.username,
      avatar: result.participant.UserData?.avatar ?? '',
    };
  }

  /** Into the lobby (opening it if you're first); not before it opens. */
  async join(userId: string, now = new Date()) {
    const slot = this.slot(now);
    if (now < slot.opensAt) {
      throw new BadRequestException(
        `The Grand Prix lobby opens at ${hhmm(slot.opensAt)} UTC`,
      );
    }
    return this.races.joinGrandPrix(userId, slot);
  }

  /** Turn the "tell me when it opens" note for the next Grand Prix on or off. */
  async remind(userId: string, on: boolean, now = new Date()) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { isGuest: true },
    });
    if (!user || user.isGuest) {
      throw new ForbiddenException('Sign in to get Grand Prix reminders');
    }
    const { date } = this.slot(now);
    if (on) {
      await this.prisma.grandPrixSignup.upsert({
        where: { date_userId: { date, userId } },
        create: { date, userId },
        update: {},
      });
    } else {
      await this.prisma.grandPrixSignup.deleteMany({ where: { date, userId } });
    }
    return { date, reminded: on };
  }

  /** Once the lobby opens, tells everyone who asked (once each). */
  async notifyOpen(now = new Date()): Promise<number> {
    const slot = this.slot(now);
    if (now < slot.opensAt || now >= slot.startsAt) return 0;
    const due = await this.prisma.grandPrixSignup.findMany({
      where: {
        date: slot.date,
        notifiedAt: null,
        User: { is: { NOT: { mutedNotifications: { has: 'reminders' } } } },
      },
      select: { userId: true },
    });
    let sent = 0;
    for (const { userId } of due) {
      const { count } = await this.prisma.grandPrixSignup.updateMany({
        where: { date: slot.date, userId, notifiedAt: null },
        data: { notifiedAt: now },
      });
      if (!count) continue;
      await this.notifications.create({
        userId,
        kind: 'grand_prix',
        type: NotificationType.ALERT,
        title: 'The Grand Prix lobby is open',
        description: `It starts at ${hhmm(slot.startsAt)} UTC. Join now to get a seat.`,
        targetUrl: GRAND_PRIX_PATH,
      });
      sent++;
    }
    return sent;
  }
}
