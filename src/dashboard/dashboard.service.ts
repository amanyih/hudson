import { Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { RatingService } from '../race/rating.service';
import { PrismaService } from '../prisma/prisma.service';
import { longestStreak } from '../progress/progress.service';
import { currentStreak } from '../stats/lesson.service';
import { rankWeakness } from '../stats/weakness';
import { normalizeUsername } from '../user/username';
import { RANKED_WHERE, rankedResult } from '../result/ranked';
import { compareKeys, MIN_TESTS, windowSize } from './improvement';
import {
  DashboardQueryDto,
  HistoryQueryDto,
  RaceHistoryQueryDto,
  Range,
} from './dto/dashboard-query.dto';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const RANGE_DAYS: Record<Range, number | null> = {
  '7d': 7,
  '30d': 30,
  '90d': 90,
  '365d': 365,
  all: null,
};

const num = (v: unknown) => (v === null || v === undefined ? null : Number(v));
const round1 = (v: unknown) => {
  const n = num(v);
  return n === null ? null : Math.round(n * 10) / 10;
};

/**
 * Everything the profile dashboard shows, computed from a user's results:
 * headline numbers, trends, activity, breakdowns, keys and races.
 */
@Injectable()
export class DashboardService {
  constructor(
    private prisma: PrismaService,
    private ratings: RatingService,
  ) {}

  /** A user id from an id or @username (404 if unknown). */
  async resolve(handle: string) {
    const key = handle.replace(/^@/, '');
    const user = await this.prisma.user.findFirst({
      where: {
        ...(UUID.test(key)
          ? { id: key }
          : { username: normalizeUsername(key) }),
        isGuest: false,
      },
      select: { id: true },
    });
    if (!user) throw new NotFoundException('User not found');
    return user.id;
  }

  private filters(
    userId: string,
    q: { language?: string; kind?: string },
  ): Prisma.Sql[] {
    const where = [Prisma.sql`r."userId" = ${userId}`];
    if (q.language) where.push(Prisma.sql`r."testLanguage" = ${q.language}`);
    if (q.kind === 'ranked') {
      where.push(rankedResult());
    } else if (q.kind) {
      where.push(Prisma.sql`r."kind" = ${q.kind}`);
    }
    return where;
  }

  async dashboard(userId: string, q: DashboardQueryDto) {
    const days = RANGE_DAYS[q.range];
    const base = Prisma.join(this.filters(userId, q), ' AND ');
    const inRange = days
      ? Prisma.sql`r."createdAt" >= now() - make_interval(days => ${days}::int)`
      : Prisma.sql`TRUE`;
    const inPrevious = days
      ? Prisma.sql`r."createdAt" < now() - make_interval(days => ${days}::int)
          AND r."createdAt" >= now() - make_interval(days => ${days * 2}::int)`
      : Prisma.sql`FALSE`;
    const local = Prisma.sql`(r."createdAt" + make_interval(mins => ${q.tz}::int))`;
    const bucket = !days || days > 120 ? 'week' : 'day';

    const [kpi] = await this.prisma.$queryRaw<Record<string, unknown>[]>`
      SELECT
        COUNT(*) FILTER (WHERE ${inRange}) AS "tests",
        AVG(r."wpm") FILTER (WHERE ${inRange}) AS "avgWpm",
        MAX(r."wpm") FILTER (WHERE ${inRange} AND ${rankedResult()}) AS "bestWpm",
        AVG(r."rawWpm") FILTER (WHERE ${inRange}) AS "avgRaw",
        AVG(r."accuracy") FILTER (WHERE ${inRange}) AS "avgAccuracy",
        AVG(r."consistency") FILTER (WHERE ${inRange} AND r."consistency" > 0) AS "avgConsistency",
        SUM(r."duration") FILTER (WHERE ${inRange}) AS "timeMs",
        AVG(r."wpm") FILTER (WHERE ${inPrevious}) AS "prevAvgWpm",
        AVG(r."accuracy") FILTER (WHERE ${inPrevious}) AS "prevAvgAccuracy",
        COUNT(*) FILTER (WHERE ${inPrevious}) AS "prevTests",
        AVG(r."wpm") FILTER (WHERE r."createdAt" >= now() - interval '7 days') AS "avg7",
        AVG(r."wpm") FILTER (WHERE r."createdAt" >= now() - interval '30 days') AS "avg30",
        AVG(r."wpm") AS "avgAll",
        MAX(r."wpm") FILTER (WHERE ${rankedResult()}) AS "bestAll"
      FROM "Result" r WHERE ${base}
    `;

    const trend = await this.prisma.$queryRaw<Record<string, unknown>[]>`
      SELECT date_trunc(${bucket}, ${local}) AS "at",
        AVG(r."wpm") AS "wpm", MAX(r."wpm") AS "best", AVG(r."rawWpm") AS "raw",
        AVG(r."accuracy") AS "accuracy", COUNT(*) AS "tests"
      FROM "Result" r WHERE ${base} AND ${inRange}
      GROUP BY 1 ORDER BY 1
    `;

    // Activity is always all practice, so the calendar matches the streak.
    const calendar = await this.prisma.$queryRaw<
      { day: Date; tests: bigint; ms: number }[]
    >`
      SELECT DATE(${local}) AS "day", COUNT(*) AS "tests", SUM(r."duration") AS "ms"
      FROM "Result" r
      WHERE r."userId" = ${userId} AND r."createdAt" >= now() - interval '371 days'
      GROUP BY 1 ORDER BY 1
    `;
    const hours = await this.prisma.$queryRaw<
      { dow: number; hour: number; tests: bigint }[]
    >`
      SELECT EXTRACT(DOW FROM ${local})::int AS "dow",
        EXTRACT(HOUR FROM ${local})::int AS "hour", COUNT(*) AS "tests"
      FROM "Result" r WHERE r."userId" = ${userId}
      GROUP BY 1, 2
    `;
    const days_ = await this.prisma.$queryRaw<{ day: Date }[]>`
      SELECT DISTINCT DATE(r."createdAt") AS "day" FROM "Result" r
      WHERE r."userId" = ${userId} ORDER BY "day"
    `;

    const languageFilters = Prisma.join(
      this.filters(userId, { kind: q.kind }),
      ' AND ',
    );
    const byLanguage = await this.prisma.$queryRaw<Record<string, unknown>[]>`
      SELECT r."testLanguage" AS "language", COUNT(*) AS "tests",
        AVG(r."wpm") AS "avgWpm", MAX(r."wpm") AS "bestWpm", AVG(r."accuracy") AS "accuracy"
      FROM "Result" r WHERE ${languageFilters} AND ${inRange}
      GROUP BY 1 ORDER BY 2 DESC
    `;
    const byTest = await this.prisma.$queryRaw<Record<string, unknown>[]>`
      SELECT r."mode", r."submode", COUNT(*) AS "tests",
        AVG(r."wpm") AS "avgWpm", MAX(r."wpm") AS "bestWpm", AVG(r."accuracy") AS "accuracy"
      FROM "Result" r WHERE ${base} AND ${inRange}
      GROUP BY 1, 2 ORDER BY 3 DESC LIMIT 8
    `;
    const kindFilters = Prisma.join(
      this.filters(userId, { language: q.language }),
      ' AND ',
    );
    const byKind = await this.prisma.$queryRaw<Record<string, unknown>[]>`
      SELECT r."kind", COUNT(*) AS "tests", AVG(r."wpm") AS "avgWpm",
        AVG(r."accuracy") AS "accuracy"
      FROM "Result" r WHERE ${kindFilters} AND ${inRange}
      GROUP BY 1 ORDER BY 2 DESC
    `;
    const byExtras = await this.prisma.$queryRaw<Record<string, unknown>[]>`
      SELECT r."punctuation", r."numbers", COUNT(*) AS "tests",
        AVG(r."wpm") AS "avgWpm", AVG(r."accuracy") AS "accuracy"
      FROM "Result" r WHERE ${base} AND ${inRange}
      GROUP BY 1, 2 ORDER BY 3 DESC
    `;

    const keysLanguage =
      q.keysLanguage ??
      q.language ??
      (byLanguage[0]?.language as string | undefined) ??
      'english';
    const [keyRows, bigramRows] = await Promise.all([
      this.prisma.userKeyStat.findMany({
        where: { userId, language: keysLanguage },
        orderBy: { attempts: 'desc' },
      }),
      this.prisma.userBigramStat.findMany({
        where: { userId, language: keysLanguage },
        orderBy: { attempts: 'desc' },
        take: 400,
      }),
    ]);
    const keyCounts = keyRows.map(k => ({
      key: k.key,
      attempts: k.attempts,
      misses: k.misses,
      latencySum: k.latencySum,
      latencyCount: k.latencyCount,
    }));
    const bigramCounts = bigramRows
      .filter(b => b.attempts >= 3)
      .map(b => ({
        key: b.bigram,
        attempts: b.attempts,
        misses: b.misses,
        latencySum: b.latencySum,
        latencyCount: b.latencyCount,
      }));
    const keyLanguages = await this.prisma.userKeyStat.groupBy({
      by: ['language'],
      where: { userId },
      _sum: { attempts: true },
      orderBy: { _sum: { attempts: 'desc' } },
    });

    const [races] = await this.prisma.$queryRaw<Record<string, unknown>[]>`
      SELECT COUNT(*) AS "entered",
        COUNT(*) FILTER (WHERE "completionTime" IS NOT NULL) AS "finished",
        COUNT(*) FILTER (WHERE "isWinner") AS "wins",
        COUNT(*) FILTER (WHERE "completionTime" IS NOT NULL AND "rank" <= 3) AS "podiums",
        AVG("rank") FILTER (WHERE "completionTime" IS NOT NULL) AS "avgRank",
        MAX("wpm") FILTER (WHERE "completionTime" IS NOT NULL) AS "bestWpm",
        MAX("score") AS "bestScore",
        AVG("accuracy") FILTER (WHERE "completionTime" IS NOT NULL) AS "avgAccuracy"
      FROM "RaceResult" WHERE "userId" = ${userId}
    `;

    const dayList = days_.map(d => d.day);
    return {
      range: q.range,
      bucket,
      kpis: {
        tests: Number(kpi.tests),
        avgWpm: round1(kpi.avgWpm),
        bestWpm: round1(kpi.bestWpm),
        avgRaw: round1(kpi.avgRaw),
        avgAccuracy: round1(kpi.avgAccuracy),
        avgConsistency: round1(kpi.avgConsistency),
        timeMs: Math.round(num(kpi.timeMs) ?? 0),
        prevAvgWpm: round1(kpi.prevAvgWpm),
        prevAvgAccuracy: round1(kpi.prevAvgAccuracy),
        prevTests: Number(kpi.prevTests),
        avg7: round1(kpi.avg7),
        avg30: round1(kpi.avg30),
        avgAll: round1(kpi.avgAll),
        bestAll: round1(kpi.bestAll),
        currentStreak: currentStreak([...dayList].reverse(), new Date()),
        longestStreak: longestStreak(dayList),
        activeDays: dayList.length,
      },
      trend: trend.map(t => ({
        at: t.at,
        wpm: round1(t.wpm),
        best: round1(t.best),
        raw: round1(t.raw),
        accuracy: round1(t.accuracy),
        tests: Number(t.tests),
      })),
      calendar: calendar.map(c => ({
        day: c.day.toISOString().slice(0, 10),
        tests: Number(c.tests),
        ms: Math.round(Number(c.ms ?? 0)),
      })),
      hours: hours.map(h => ({
        dow: h.dow,
        hour: h.hour,
        tests: Number(h.tests),
      })),
      breakdowns: {
        byLanguage: byLanguage.map(b => ({
          language: b.language as string,
          tests: Number(b.tests),
          avgWpm: round1(b.avgWpm),
          bestWpm: round1(b.bestWpm),
          accuracy: round1(b.accuracy),
        })),
        byTest: byTest.map(b => ({
          mode: b.mode as string,
          submode: Number(b.submode),
          tests: Number(b.tests),
          avgWpm: round1(b.avgWpm),
          bestWpm: round1(b.bestWpm),
          accuracy: round1(b.accuracy),
        })),
        byKind: byKind.map(b => ({
          kind: b.kind as string,
          tests: Number(b.tests),
          avgWpm: round1(b.avgWpm),
          accuracy: round1(b.accuracy),
        })),
        byExtras: byExtras.map(b => ({
          punctuation: Boolean(b.punctuation),
          numbers: Boolean(b.numbers),
          tests: Number(b.tests),
          avgWpm: round1(b.avgWpm),
          accuracy: round1(b.accuracy),
        })),
      },
      keys: {
        language: keysLanguage,
        languages: keyLanguages.map(l => l.language),
        rows: keyCounts,
        weakness: rankWeakness(keyCounts),
        bigrams: rankWeakness(bigramCounts),
      },
      races: {
        entered: Number(races.entered),
        finished: Number(races.finished),
        wins: Number(races.wins),
        podiums: Number(races.podiums),
        avgRank: round1(races.avgRank),
        bestWpm: round1(races.bestWpm),
        bestScore: round1(races.bestScore),
        avgAccuracy: round1(races.avgAccuracy),
        rating: await this.ratings.mine(userId),
      },
    };
  }

  /**
   * What anyone can see on a public profile: headline numbers, personal
   * bests, the activity calendar and race totals. Keys, timing habits,
   * breakdowns and the full history stay private.
   */
  async publicView(userId: string, tz: number) {
    const full = await this.dashboard(userId, {
      range: 'all',
      tz,
    } as DashboardQueryDto);
    const bests = await this.prisma.$queryRaw<
      {
        mode: string;
        submode: number;
        testLanguage: string;
        wpm: number;
        accuracy: number;
        createdAt: Date;
      }[]
    >`
      SELECT DISTINCT ON (r."mode", r."submode", r."testLanguage")
        r."mode", r."submode", r."testLanguage", r."wpm", r."accuracy", r."createdAt"
      FROM "Result" r
      WHERE r."userId" = ${userId} AND ${rankedResult()}
      ORDER BY r."mode", r."submode", r."testLanguage", r."wpm" DESC, r."createdAt" ASC
    `;
    const k = full.kpis;
    return {
      kpis: {
        bestWpm: k.bestAll,
        avg30: k.avg30,
        tests: k.tests,
        timeMs: k.timeMs,
        currentStreak: k.currentStreak,
        longestStreak: k.longestStreak,
        activeDays: k.activeDays,
      },
      bests: bests
        .sort((a, b) => b.wpm - a.wpm)
        .slice(0, 12)
        .map(b => ({
          mode: b.mode,
          submode: b.submode,
          language: b.testLanguage,
          wpm: Math.round(b.wpm * 10) / 10,
          accuracy: Math.round(b.accuracy * 10) / 10,
          at: b.createdAt,
        })),
      calendar: full.calendar,
      races: full.races,
    };
  }

  /**
   * Per-key change between the user's first tests and their latest ones in
   * one language (their most-typed one by default). Null until there's
   * enough history to compare.
   */
  async improvement(userId: string, language?: string) {
    const lang =
      language ??
      (
        await this.prisma.$queryRaw<{ testLanguage: string }[]>`
          SELECT r."testLanguage" FROM "Result" r
          WHERE r."userId" = ${userId} AND r."keyStats" IS NOT NULL
          GROUP BY 1 ORDER BY COUNT(*) DESC LIMIT 1
        `
      )[0]?.testLanguage;
    if (!lang) return null;
    const where = Prisma.sql`r."userId" = ${userId} AND r."testLanguage" = ${lang}
      AND r."keyStats" IS NOT NULL AND NOT r."flagged"`;
    const [{ total }] = await this.prisma.$queryRaw<{ total: bigint }[]>`
      SELECT COUNT(*) AS "total" FROM "Result" r WHERE ${where}
    `;
    const tests = Number(total);
    if (tests < MIN_TESTS) {
      return { language: lang, tests, needed: MIN_TESTS, keys: [] };
    }
    const size = windowSize(tests);
    const rows = await this.prisma.$queryRaw<
      {
        win: 'before' | 'after';
        key: string;
        attempts: number;
        misses: number;
        latencySum: number;
        latencyCount: number;
      }[]
    >`
      WITH ordered AS (
        SELECT r."keyStats",
          ROW_NUMBER() OVER (ORDER BY r."createdAt" ASC) AS "first",
          ROW_NUMBER() OVER (ORDER BY r."createdAt" DESC) AS "last"
        FROM "Result" r WHERE ${where}
      ), windows AS (
        SELECT "keyStats",
          CASE WHEN "first" <= ${size} THEN 'before'
               WHEN "last" <= ${size} THEN 'after' END AS "win"
        FROM ordered
      )
      SELECT w."win", k.key,
        SUM((k.value->>0)::float)::float AS "attempts",
        SUM((k.value->>1)::float)::float AS "misses",
        SUM((k.value->>2)::float)::float AS "latencySum",
        SUM((k.value->>3)::float)::float AS "latencyCount"
      FROM windows w, jsonb_each(w."keyStats") k
      WHERE w."win" IS NOT NULL AND jsonb_typeof(k.value) = 'array'
      GROUP BY 1, 2
    `;
    const [speeds] = await this.prisma.$queryRaw<
      { before: number | null; after: number | null }[]
    >`
      WITH ordered AS (
        SELECT r."wpm", r."kind",
          ROW_NUMBER() OVER (ORDER BY r."createdAt" ASC) AS "first",
          ROW_NUMBER() OVER (ORDER BY r."createdAt" DESC) AS "last"
        FROM "Result" r WHERE ${where}
      )
      SELECT AVG("wpm") FILTER (WHERE "first" <= ${size}) AS "before",
        AVG("wpm") FILTER (WHERE "last" <= ${size}) AS "after"
      FROM ordered
    `;
    const window = (name: 'before' | 'after') =>
      new Map(rows.filter(r => r.win === name).map(r => [r.key, r]));
    return {
      language: lang,
      tests,
      window: size,
      wpm: {
        before: speeds?.before === null ? null : Math.round(speeds.before),
        after: speeds?.after === null ? null : Math.round(speeds.after),
      },
      keys: compareKeys(window('before'), window('after')),
    };
  }

  /** Paginated, filtered, sortable practice history. */
  async history(userId: string, q: HistoryQueryDto) {
    const where: Prisma.ResultWhereInput = { userId };
    if (q.language) where.testLanguage = q.language;
    if (q.kind === 'ranked') Object.assign(where, RANKED_WHERE);
    else if (q.kind) where.kind = q.kind;
    if (q.mode) where.mode = q.mode;
    if (q.submode) where.submode = q.submode;
    if (q.from || q.to) {
      where.createdAt = {
        ...(q.from ? { gte: new Date(q.from) } : {}),
        ...(q.to ? { lte: new Date(q.to) } : {}),
      };
    }
    const sortField = {
      date: 'createdAt',
      wpm: 'wpm',
      accuracy: 'accuracy',
      duration: 'duration',
    }[q.sort] as 'createdAt' | 'wpm' | 'accuracy' | 'duration';
    const [items, total] = await Promise.all([
      this.prisma.result.findMany({
        where,
        orderBy: [{ [sortField]: q.order }, { createdAt: 'desc' }],
        skip: q.page * q.limit,
        take: q.limit,
        select: {
          id: true,
          kind: true,
          wpm: true,
          rawWpm: true,
          accuracy: true,
          consistency: true,
          mode: true,
          submode: true,
          testLanguage: true,
          punctuation: true,
          numbers: true,
          duration: true,
          flagged: true,
          createdAt: true,
        },
      }),
      this.prisma.result.count({ where }),
    ]);
    return { items, total, page: q.page, limit: q.limit };
  }

  /** Paginated race history, newest first. */
  async races(userId: string, q: RaceHistoryQueryDto) {
    const [rows, total] = await Promise.all([
      this.prisma.raceResult.findMany({
        where: { userId },
        include: {
          race: {
            select: {
              id: true,
              name: true,
              subMode: true,
              language: true,
              createdAt: true,
              participants: true,
            },
          },
        },
        orderBy: { race: { createdAt: 'desc' } },
        skip: q.page * q.limit,
        take: q.limit,
      }),
      this.prisma.raceResult.count({ where: { userId } }),
    ]);
    return {
      items: rows.map(({ race, ...r }) => ({
        id: r.id,
        rank: r.rank,
        isWinner: r.isWinner,
        wpm: r.wpm,
        accuracy: r.accuracy,
        score: r.score,
        completionTime: r.completionTime,
        ratingChange: r.ratingChange,
        race: {
          id: race.id,
          name: race.name,
          subMode: race.subMode,
          language: race.language,
          racers: race.participants.length,
          createdAt: race.createdAt,
        },
      })),
      total,
      page: q.page,
      limit: q.limit,
    };
  }
}
