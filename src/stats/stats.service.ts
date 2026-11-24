import { LANGUAGES } from '../shared/types/types.config';
import { Injectable } from '@nestjs/common';
import { RaceStatus } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { RaceService } from '../race/race.service';
import { publicTypist, rankedResult } from '../result/ranked';

export type PublicStats = {
  racers: number;
  testsCompleted: number;
  racesFinished: number;
  topWpm: number;
  /** Live (from the race server). */
  live: { racing: number; open: number; racersOnline: number };
  testsToday: number;
  /** All practice keystrokes ÷ 5. */
  wordsTyped: number;
  fastestToday: {
    userId: string;
    username: string;
    displayName: string;
    wpm: number;
  } | null;
  avgAccuracyToday: number;
  /** Results that set someone's personal best, newest first. */
  recentPbs: {
    userId: string;
    username: string;
    displayName: string;
    wpm: number;
    at: string;
  }[];
  /** Tests completed in each of the last 24 hours, oldest first. */
  testsPerHour: number[];
  languages: number;
  podium: {
    userId: string;
    username: string;
    displayName: string;
    avatar: string;
    wpm: number;
  }[];
};

const CACHE_MS = 10_000;

@Injectable()
export class StatsService {
  private cache?: { at: number; value: PublicStats };

  constructor(
    private prisma: PrismaService,
    private races: RaceService,
  ) {}

  async publicStats(): Promise<PublicStats> {
    if (this.cache && Date.now() - this.cache.at < CACHE_MS) {
      return this.cache.value;
    }

    const [racers, testsCompleted, racesFinished, podium] = await Promise.all([
      this.prisma.user.count(),
      this.prisma.result.count(),
      this.prisma.race.count({ where: { status: RaceStatus.FINISHED } }),
      this.prisma.$queryRaw<PublicStats['podium']>`
        SELECT best.* FROM (
          SELECT DISTINCT ON (r."userId") r."userId", r."wpm",
            u."username",
            COALESCE(NULLIF(ud."displayName", ''), u."username") AS "displayName",
            COALESCE(ud."avatar", '') AS "avatar"
          FROM "Result" r
          JOIN "User" u ON u."id" = r."userId"
          LEFT JOIN "UserData" ud ON ud."userId" = r."userId"
          WHERE ${rankedResult()} AND ${publicTypist()}
          ORDER BY r."userId", r."wpm" DESC
        ) best
        ORDER BY best."wpm" DESC
        LIMIT 3
      `,
    ]);

    const since = new Date(Date.now() - 24 * 60 * 60 * 1000);
    const [[today], [fastest], hours, recentPbs, [totals], pulse] =
      await Promise.all([
        this.prisma.$queryRaw<{ tests: bigint; accuracy: number | null }[]>`
          SELECT COUNT(*) AS "tests", AVG("accuracy") AS "accuracy"
          FROM "Result" WHERE "createdAt" >= ${since}
        `,
        this.prisma.$queryRaw<PublicStats['fastestToday'][]>`
          SELECT r."userId", u."username",
            COALESCE(NULLIF(ud."displayName", ''), u."username") AS "displayName",
            r."wpm"
          FROM "Result" r
          JOIN "User" u ON u."id" = r."userId"
          LEFT JOIN "UserData" ud ON ud."userId" = r."userId"
          WHERE r."createdAt" >= ${since} AND ${rankedResult()} AND ${publicTypist()}
          ORDER BY r."wpm" DESC LIMIT 1
        `,
        this.prisma.$queryRaw<{ hour: number; tests: bigint }[]>`
          SELECT FLOOR(EXTRACT(EPOCH FROM (NOW() - "createdAt")) / 3600)::int AS "hour",
            COUNT(*) AS "tests"
          FROM "Result" WHERE "createdAt" >= ${since}
          GROUP BY 1
        `,
        this.prisma.$queryRaw<
          {
            userId: string;
            username: string;
            displayName: string;
            wpm: number;
            at: Date;
          }[]
        >`
          SELECT r."userId", u."username",
            COALESCE(NULLIF(ud."displayName", ''), u."username") AS "displayName",
            r."wpm", r."createdAt" AS "at"
          FROM "Result" r
          JOIN "User" u ON u."id" = r."userId"
          JOIN "UserData" ud ON ud."userId" = r."userId"
          WHERE r."wpm" >= ud."personalBest" AND ${rankedResult()} AND ${publicTypist()}
          ORDER BY r."createdAt" DESC LIMIT 5
        `,
        this.prisma.$queryRaw<{ chars: bigint | null; languages: bigint }[]>`
          SELECT SUM("charactersTotal") AS "chars",
            COUNT(DISTINCT "testLanguage") AS "languages"
          FROM "Result"
        `,
        this.races.pulse(),
      ]);

    const testsPerHour = new Array<number>(24).fill(0);
    for (const h of hours) {
      if (h.hour >= 0 && h.hour < 24)
        testsPerHour[23 - h.hour] = Number(h.tests);
    }

    const value: PublicStats = {
      racers,
      testsCompleted,
      racesFinished,
      topWpm: podium[0]?.wpm ?? 0,
      live: {
        racing: pulse.racing,
        open: pulse.open,
        racersOnline: pulse.racersOnline,
      },
      testsToday: Number(today?.tests ?? 0),
      wordsTyped: Math.round(Number(totals?.chars ?? 0) / 5),
      fastestToday: fastest ?? null,
      avgAccuracyToday: Math.round((today?.accuracy ?? 0) * 10) / 10,
      recentPbs: recentPbs.map(r => ({ ...r, at: r.at.toISOString() })),
      testsPerHour,
      languages: LANGUAGES.length,
      podium,
    };
    this.cache = { at: Date.now(), value };
    return value;
  }
}
