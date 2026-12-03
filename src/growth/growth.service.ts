import { Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';

export type GrowthKind =
  | 'race_created'
  | 'link_arrival'
  | 'rematch'
  | 'challenge'
  | 'share'
  | 'guest_claimed';

/** A racer counts as "new from a link" if their account is this young. */
export const NEW_RACER_MS = 30 * 60 * 1000;

export type GrowthWeek = {
  /** Monday of the week (UTC), YYYY-MM-DD. */
  week: string;
  racesCreated: number;
  /** New racers whose first race was someone else's lobby. */
  linkArrivals: number;
  /** linkArrivals / racesCreated: above 1 means racing grows on its own. */
  arrivalsPerRace: number;
  rematches: number;
  challenges: number;
  shares: number;
  guestsSignedUp: number;
};

/**
 * Counts what brings new racers in. Recording never throws: measuring must
 * not break racing.
 */
@Injectable()
export class GrowthService {
  private readonly logger = new Logger(GrowthService.name);

  constructor(private readonly prisma: PrismaService) {}

  record(
    kind: GrowthKind,
    data: {
      userId?: string;
      raceId?: string;
      meta?: Prisma.InputJsonValue;
    } = {},
  ) {
    void this.prisma.growthEvent
      .create({ data: { kind, ...data } })
      .catch(error =>
        this.logger.warn({ err: error, kind }, 'Recording growth event failed'),
      );
  }

  async weekly(weeks = 8): Promise<GrowthWeek[]> {
    const rows = await this.prisma.$queryRaw<
      { week: Date; kind: string; n: bigint }[]
    >`
      SELECT date_trunc('week', "createdAt") AS week, kind, COUNT(*) AS n
      FROM "GrowthEvent"
      WHERE "createdAt" >= date_trunc('week', now()) - make_interval(weeks => ${weeks - 1}::int)
      GROUP BY 1, 2`;
    const out = new Map<string, GrowthWeek>();
    const start = new Date();
    start.setUTCHours(0, 0, 0, 0);
    start.setUTCDate(start.getUTCDate() - ((start.getUTCDay() + 6) % 7));
    for (let i = weeks - 1; i >= 0; i--) {
      const d = new Date(start);
      d.setUTCDate(d.getUTCDate() - i * 7);
      const key = d.toISOString().slice(0, 10);
      out.set(key, {
        week: key,
        racesCreated: 0,
        linkArrivals: 0,
        arrivalsPerRace: 0,
        rematches: 0,
        challenges: 0,
        shares: 0,
        guestsSignedUp: 0,
      });
    }
    const field: Record<string, keyof GrowthWeek> = {
      race_created: 'racesCreated',
      link_arrival: 'linkArrivals',
      rematch: 'rematches',
      challenge: 'challenges',
      share: 'shares',
      guest_claimed: 'guestsSignedUp',
    };
    for (const r of rows) {
      const week = out.get(new Date(r.week).toISOString().slice(0, 10));
      const key = field[r.kind];
      if (week && key) (week[key] as number) += Number(r.n);
    }
    for (const w of out.values()) {
      w.arrivalsPerRace = w.racesCreated
        ? Math.round((w.linkArrivals / w.racesCreated) * 100) / 100
        : 0;
    }
    return [...out.values()];
  }
}
