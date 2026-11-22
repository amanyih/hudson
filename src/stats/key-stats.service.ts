import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { StatMap } from '../shared/validators/stat-map';
import { rankWeakness } from './weakness';

type Db = PrismaService | Prisma.TransactionClient;

function columns(map: StatMap | null | undefined, sign: 1 | -1) {
  const entries = Object.entries(map ?? {});
  return {
    keys: entries.map(([k]) => k),
    attempts: entries.map(([, v]) => sign * v[0]),
    misses: entries.map(([, v]) => sign * v[1]),
    latencySum: entries.map(([, v]) => sign * v[2]),
    latencyCount: entries.map(([, v]) => sign * v[3]),
  };
}

const toRows = <
  T extends {
    attempts: number;
    misses: number;
    latencySum: number;
    latencyCount: number;
  },
>(
  rows: T[],
  key: (row: T) => string,
) =>
  rows.map(r => ({
    key: key(r),
    attempts: r.attempts,
    misses: r.misses,
    latencySum: r.latencySum,
    latencyCount: r.latencyCount,
    errorRate: r.attempts
      ? Math.round((r.misses / r.attempts) * 1000) / 1000
      : 0,
    avgLatency: r.latencyCount
      ? Math.round(r.latencySum / r.latencyCount)
      : null,
  }));

/** Running per-key and per-letter-pair totals that feed Smart practice. */
@Injectable()
export class KeyStatsService {
  constructor(private prisma: PrismaService) {}

  /** For writes outside a transaction. */
  get db(): Db {
    return this.prisma;
  }

  /** Add (sign 1) or remove (sign -1) one test's counts. */
  async apply(
    db: Db,
    userId: string,
    language: string,
    keyStats: StatMap | null | undefined,
    bigramStats: StatMap | null | undefined,
    sign: 1 | -1 = 1,
  ) {
    const k = columns(keyStats, sign);
    if (k.keys.length) {
      await db.$executeRaw`
        INSERT INTO "UserKeyStat"
          ("userId", "language", "key", "attempts", "misses", "latencySum", "latencyCount", "updatedAt")
        SELECT ${userId}, ${language}, t.k, t.a, t.m, t.l, t.c, NOW()
        FROM unnest(${k.keys}::text[], ${k.attempts}::int[], ${k.misses}::int[],
                    ${k.latencySum}::float8[], ${k.latencyCount}::int[]) AS t(k, a, m, l, c)
        ON CONFLICT ("userId", "language", "key") DO UPDATE SET
          "attempts" = GREATEST("UserKeyStat"."attempts" + EXCLUDED."attempts", 0),
          "misses" = GREATEST("UserKeyStat"."misses" + EXCLUDED."misses", 0),
          "latencySum" = GREATEST("UserKeyStat"."latencySum" + EXCLUDED."latencySum", 0),
          "latencyCount" = GREATEST("UserKeyStat"."latencyCount" + EXCLUDED."latencyCount", 0),
          "updatedAt" = NOW()
      `;
      await db.$executeRaw`
        DELETE FROM "UserKeyStat" WHERE "userId" = ${userId} AND "attempts" <= 0
      `;
    }
    const b = columns(bigramStats, sign);
    if (b.keys.length) {
      await db.$executeRaw`
        INSERT INTO "UserBigramStat"
          ("userId", "language", "bigram", "attempts", "misses", "latencySum", "latencyCount", "updatedAt")
        SELECT ${userId}, ${language}, t.k, t.a, t.m, t.l, t.c, NOW()
        FROM unnest(${b.keys}::text[], ${b.attempts}::int[], ${b.misses}::int[],
                    ${b.latencySum}::float8[], ${b.latencyCount}::int[]) AS t(k, a, m, l, c)
        ON CONFLICT ("userId", "language", "bigram") DO UPDATE SET
          "attempts" = GREATEST("UserBigramStat"."attempts" + EXCLUDED."attempts", 0),
          "misses" = GREATEST("UserBigramStat"."misses" + EXCLUDED."misses", 0),
          "latencySum" = GREATEST("UserBigramStat"."latencySum" + EXCLUDED."latencySum", 0),
          "latencyCount" = GREATEST("UserBigramStat"."latencyCount" + EXCLUDED."latencyCount", 0),
          "updatedAt" = NOW()
      `;
      await db.$executeRaw`
        DELETE FROM "UserBigramStat" WHERE "userId" = ${userId} AND "attempts" <= 0
      `;
    }
  }

  async keys(userId: string, language: string) {
    const rows = await this.prisma.userKeyStat.findMany({
      where: { userId, language },
      orderBy: { attempts: 'desc' },
    });
    return toRows(rows, r => r.key);
  }

  async bigrams(userId: string, language: string, limit: number) {
    const rows = await this.prisma.userBigramStat.findMany({
      where: { userId, language },
      orderBy: { attempts: 'desc' },
      take: limit,
    });
    return toRows(rows, r => r.bigram);
  }

  /** Ranked weak keys and letter pairs for Smart practice. */
  async weakness(userId: string, language: string) {
    const [keys, bigrams] = await Promise.all([
      this.keys(userId, language),
      this.bigrams(userId, language, 400),
    ]);
    return {
      language,
      keystrokes: keys.reduce((sum, k) => sum + k.attempts, 0),
      keys: rankWeakness(keys),
      bigrams: rankWeakness(bigrams.filter(b => b.attempts >= 3)).slice(0, 50),
    };
  }
}
