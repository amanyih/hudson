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

type StoredRow = {
  attempts: number;
  misses: number;
  latencySum: number;
  latencyCount: number;
  recentAttempts: number;
  recentMisses: number;
  recentLatencySum: number;
  recentLatencyCount: number;
};

/** Recent counts shrunk this small carry no signal: use the lifetime ones. */
const RECENT_FLOOR = 0.5;

/**
 * Lifetime counts (exact; how much you've typed), with the error rate and
 * speed taken from the recency-weighted counts, so a key you've since
 * fixed stops looking weak.
 */
export function recentRates(r: StoredRow) {
  const recent = r.recentAttempts >= RECENT_FLOOR;
  const attempts = recent ? r.recentAttempts : r.attempts;
  const misses = recent ? r.recentMisses : r.misses;
  const timed = r.recentLatencyCount >= RECENT_FLOOR;
  const latencySum = timed ? r.recentLatencySum : r.latencySum;
  const latencyCount = timed ? r.recentLatencyCount : r.latencyCount;
  return {
    errorRate: attempts ? Math.min(1, misses / attempts) : 0,
    avgLatency: latencyCount ? latencySum / latencyCount : null,
  };
}

const toRows = <T extends StoredRow>(rows: T[], key: (row: T) => string) =>
  rows.map(r => {
    const { errorRate, avgLatency } = recentRates(r);
    return {
      key: key(r),
      attempts: r.attempts,
      misses: r.misses,
      latencySum: r.latencySum,
      latencyCount: r.latencyCount,
      errorRate: Math.round(errorRate * 1000) / 1000,
      avgLatency: avgLatency === null ? null : Math.round(avgLatency),
    };
  });

/** Days for a test's weight in the recent counts to halve. */
export function recentHalfLifeDays() {
  const days = Number(process.env.RECENT_HALF_LIFE_DAYS ?? 14);
  return Number.isFinite(days) && days > 0 ? days : 14;
}

/** Running per-key and per-letter-pair totals that feed Smart practice. */
@Injectable()
export class KeyStatsService {
  constructor(private prisma: PrismaService) {}

  /** For writes outside a transaction. */
  get db(): Db {
    return this.prisma;
  }

  /**
   * Add (sign 1) or remove (sign -1) one test's counts. Lifetime totals
   * change by exactly the test's counts; the recent totals first decay to
   * now, then gain the test (or lose it, weighted by its age `at`).
   */
  async apply(
    db: Db,
    userId: string,
    language: string,
    keyStats: StatMap | null | undefined,
    bigramStats: StatMap | null | undefined,
    sign: 1 | -1 = 1,
    at: Date = new Date(),
  ) {
    await this.upsert(
      db,
      'UserKeyStat',
      'key',
      userId,
      language,
      keyStats,
      sign,
      at,
    );
    await this.upsert(
      db,
      'UserBigramStat',
      'bigram',
      userId,
      language,
      bigramStats,
      sign,
      at,
    );
  }

  private async upsert(
    db: Db,
    table: 'UserKeyStat' | 'UserBigramStat',
    column: 'key' | 'bigram',
    userId: string,
    language: string,
    map: StatMap | null | undefined,
    sign: 1 | -1,
    at: Date,
  ) {
    const c = columns(map, sign);
    if (!c.keys.length) return;
    const halfLife = recentHalfLifeDays() * 86_400;
    const T = Prisma.raw(`"${table}"`);
    const K = Prisma.raw(`"${column}"`);
    // How much the test still counts (1 when new) and how much a row's
    // recent counts have faded since it was last written.
    const weight = Prisma.sql`power(0.5, GREATEST(EXTRACT(EPOCH FROM (NOW() - ${at}::timestamptz)), 0) / ${halfLife}::float8)`;
    const fade = Prisma.sql`power(0.5, GREATEST(EXTRACT(EPOCH FROM (NOW() - ${T}."updatedAt")), 0) / ${halfLife}::float8)`;
    const recent = (name: string) => {
      const col = Prisma.raw(`"${name}"`);
      return Prisma.sql`${col} = GREATEST(${T}.${col} * ${fade} + EXCLUDED.${col}, 0)`;
    };
    const total = (name: string) => {
      const col = Prisma.raw(`"${name}"`);
      return Prisma.sql`${col} = GREATEST(${T}.${col} + EXCLUDED.${col}, 0)`;
    };
    await db.$executeRaw`
      INSERT INTO ${T}
        ("userId", "language", ${K}, "attempts", "misses", "latencySum", "latencyCount",
         "recentAttempts", "recentMisses", "recentLatencySum", "recentLatencyCount", "updatedAt")
      SELECT ${userId}, ${language}, t.k, t.a, t.m, t.l, t.c,
             t.a * w.w, t.m * w.w, t.l * w.w, t.c * w.w, NOW()
      FROM unnest(${c.keys}::text[], ${c.attempts}::int[], ${c.misses}::int[],
                  ${c.latencySum}::float8[], ${c.latencyCount}::int[]) AS t(k, a, m, l, c),
           (SELECT ${weight} AS w) AS w
      ON CONFLICT ("userId", "language", ${K}) DO UPDATE SET
        ${total('attempts')},
        ${total('misses')},
        ${total('latencySum')},
        ${total('latencyCount')},
        ${recent('recentAttempts')},
        ${recent('recentMisses')},
        ${recent('recentLatencySum')},
        ${recent('recentLatencyCount')},
        "updatedAt" = NOW()
    `;
    await db.$executeRaw`
      DELETE FROM ${T} WHERE "userId" = ${userId} AND "attempts" <= 0
    `;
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
    // Rates from recent typing; confidence from everything you've typed.
    const asCounts = (rows: typeof keys) =>
      rows.map(r => ({
        key: r.key,
        attempts: r.attempts,
        misses: r.errorRate * r.attempts,
        latencySum: (r.avgLatency ?? 0) * r.latencyCount,
        latencyCount: r.avgLatency === null ? 0 : r.latencyCount,
      }));
    return {
      language,
      keystrokes: keys.reduce((sum, k) => sum + k.attempts, 0),
      keys: rankWeakness(asCounts(keys)),
      bigrams: rankWeakness(
        asCounts(bigrams.filter(b => b.attempts >= 3)),
      ).slice(0, 50),
    };
  }
}
