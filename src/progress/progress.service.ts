import { Injectable } from '@nestjs/common';
import { Badge, NotificationType, Prisma } from '@prisma/client';
import {
  BADGE_DEFINITIONS,
  earned,
  progressToward,
  Totals,
} from '../badge/badge.definitions';
import { PrismaService } from '../prisma/prisma.service';
import { rankedResult } from '../result/ranked';

type Tx = Prisma.TransactionClient;

export const XP = {
  practiceTest: 10,
  raceCompleted: 20,
  raceWin: 50,
} as const;

/**
 * Derives a user's stats, XP and badges from their stored results so the
 * numbers can always be recomputed (e.g. after deleting a result) and never
 * drift.
 */
@Injectable()
export class ProgressService {
  constructor(private prisma: PrismaService) {}

  /** Recompute inside a fresh transaction. */
  refresh(userId: string) {
    return this.prisma.$transaction(tx => this.refreshWithin(tx, userId));
  }

  /** Recompute inside the caller's transaction; returns newly earned badges. */
  async refreshWithin(tx: Tx, userId: string): Promise<Badge[]> {
    const totals = await this.totals(tx, userId);

    const earnedKeys = BADGE_DEFINITIONS.filter(b => earned(b, totals)).map(
      b => b.key,
    );
    const badges = earnedKeys.length
      ? await tx.badge.findMany({ where: { key: { in: earnedKeys } } })
      : [];
    const owned = await tx.userAchievement.findMany({
      where: { userId },
      select: { badgeId: true, Badge: { select: { xp: true } } },
    });
    const ownedIds = new Set(owned.map(a => a.badgeId));
    const newBadges = badges.filter(b => !ownedIds.has(b.id));

    if (newBadges.length) {
      await tx.userAchievement.createMany({
        data: newBadges.map(b => ({ userId, badgeId: b.id })),
        skipDuplicates: true,
      });
      await tx.notification.createMany({
        data: newBadges.map(b => ({
          userId,
          title: `Badge unlocked: ${b.name}`,
          description: `${b.description} (+${b.xp} XP)`,
          type: NotificationType.SUCCESS,
          kind: `badge_${b.type.toLowerCase()}`,
          targetUrl: '/profile',
        })),
      });
    }

    const badgeXp =
      owned.reduce((sum, a) => sum + a.Badge.xp, 0) +
      newBadges.reduce((sum, b) => sum + b.xp, 0);
    const xp =
      totals.tests * XP.practiceTest +
      totals.racesCompleted * XP.raceCompleted +
      totals.raceWins * XP.raceWin +
      badgeXp;

    const stats = {
      personalBest: totals.bestWpm,
      completedTests: totals.tests,
      timeSpent: totals.timeSpentMs,
      xp,
    };
    const before = await tx.userData.findUnique({
      where: { userId },
      select: { xp: true },
    });
    await tx.userData.upsert({
      where: { userId },
      create: { userId, ...stats },
      update: stats,
    });
    const level = levelOf(xp);
    if (before && level > levelOf(before.xp)) {
      await tx.notification.create({
        data: {
          userId,
          title: `Level ${level}`,
          description: `You reached level ${level}. Keep typing and racing to level up again.`,
          type: NotificationType.SUCCESS,
          kind: 'level_up',
          targetUrl: '/profile',
        },
      });
    }

    return newBadges;
  }

  /** How close the user is to each badge they don't have yet. */
  async badgeProgress(userId: string) {
    const totals = await this.totals(this.prisma, userId);
    return Object.fromEntries(
      BADGE_DEFINITIONS.map(b => [
        b.key,
        {
          ...progressToward(b, totals),
          metric: b.goal.metric,
          earned: earned(b, totals),
        },
      ]),
    );
  }

  private async totals(tx: Tx, userId: string): Promise<Totals> {
    const [[practice], days, [races], friends, account] = await Promise.all([
      tx.$queryRaw<
        {
          tests: bigint;
          bestWpm: number | null;
          bestBurst: number | null;
          timeSpentMs: number | null;
          accurate95: bigint;
          accurate98: bigint;
          flawless: bigint;
          consistent90: bigint;
          consistent95: bigint;
          longTimed: bigint;
          longWords: bigint;
          punctuationTests: bigint;
          numberTests: bigint;
          amharicTests: bigint;
          languages: bigint;
        }[]
      >`
        SELECT
          COUNT(*) AS "tests",
          MAX("wpm") FILTER (WHERE ${rankedResult('')}) AS "bestWpm",
          MAX("burst") FILTER (WHERE ${rankedResult('')}) AS "bestBurst",
          SUM("duration") AS "timeSpentMs",
          COUNT(*) FILTER (WHERE "accuracy" >= 95) AS "accurate95",
          COUNT(*) FILTER (WHERE "accuracy" >= 98) AS "accurate98",
          COUNT(*) FILTER (WHERE "accuracy" >= 100 AND "charactersTotal" >= 100) AS "flawless",
          COUNT(*) FILTER (WHERE "consistency" >= 90) AS "consistent90",
          COUNT(*) FILTER (WHERE "consistency" >= 95) AS "consistent95",
          COUNT(*) FILTER (WHERE "mode" = 'TIME' AND "submode" >= 120) AS "longTimed",
          COUNT(*) FILTER (WHERE "mode" = 'WORDS' AND "submode" >= 100) AS "longWords",
          COUNT(*) FILTER (WHERE "punctuation") AS "punctuationTests",
          COUNT(*) FILTER (WHERE "numbers") AS "numberTests",
          COUNT(*) FILTER (WHERE "testLanguage" = 'amharic') AS "amharicTests",
          COUNT(DISTINCT "testLanguage") AS "languages"
        FROM "Result" WHERE "userId" = ${userId} AND NOT "flagged"
      `,
      tx.$queryRaw<{ day: Date }[]>`
        SELECT DISTINCT DATE("createdAt") AS "day"
        FROM "Result" WHERE "userId" = ${userId} AND NOT "flagged"
        ORDER BY "day"
      `,
      tx.$queryRaw<
        {
          completed: bigint;
          wins: bigint;
          podiums: bigint;
          bestWpm: number | null;
        }[]
      >`
        SELECT
          COUNT(*) FILTER (WHERE rr."completionTime" IS NOT NULL) AS "completed",
          COUNT(*) FILTER (WHERE rr."isWinner") AS "wins",
          -- A podium needs someone to beat: another racer or a ghost.
          COUNT(*) FILTER (
            WHERE rr."completionTime" IS NOT NULL AND rr."rank" BETWEEN 1 AND 3
              AND cardinality(r."participants")
                + COALESCE(jsonb_array_length(r."ghosts"), 0) >= 2
          ) AS "podiums",
          MAX(rr."wpm") FILTER (WHERE rr."completionTime" IS NOT NULL) AS "bestWpm"
        FROM "RaceResult" rr JOIN "Race" r ON r."id" = rr."raceId"
        WHERE rr."userId" = ${userId}
      `,
      tx.friendship.count({
        where: {
          status: 'ACCEPTED',
          OR: [{ requesterId: userId }, { addresseeId: userId }],
        },
      }),
      tx.user.findUnique({
        where: { id: userId },
        select: { verified: true, twoFactor: true },
      }),
    ]);

    return {
      bestWpm: practice.bestWpm ?? 0,
      bestBurst: practice.bestBurst ?? 0,
      tests: Number(practice.tests),
      timeSpentMs: practice.timeSpentMs ?? 0,
      accurate95: Number(practice.accurate95),
      accurate98: Number(practice.accurate98),
      flawless: Number(practice.flawless),
      consistent90: Number(practice.consistent90),
      consistent95: Number(practice.consistent95),
      longTimed: Number(practice.longTimed),
      longWords: Number(practice.longWords),
      punctuationTests: Number(practice.punctuationTests),
      numberTests: Number(practice.numberTests),
      amharicTests: Number(practice.amharicTests),
      languages: Number(practice.languages),
      activeDays: days.length,
      longestStreak: longestStreak(days.map(d => d.day)),
      racesCompleted: Number(races.completed),
      raceWins: Number(races.wins),
      podiums: Number(races.podiums),
      bestRaceWpm: races.bestWpm ?? 0,
      friends,
      verified: account?.verified ? 1 : 0,
      twoFactor: account?.twoFactor ? 1 : 0,
    };
  }
}

const DAY = 24 * 60 * 60 * 1000;

/** Longest run of consecutive calendar days (input sorted ascending). */
export function longestStreak(days: Date[]) {
  let best = 0;
  let run = 0;
  let previous: number | null = null;
  for (const day of days) {
    const t = Date.UTC(
      day.getUTCFullYear(),
      day.getUTCMonth(),
      day.getUTCDate(),
    );
    run = previous !== null && t - previous === DAY ? run + 1 : 1;
    best = Math.max(best, run);
    previous = t;
  }
  return best;
}

/** Level from XP: level n needs 250·(1 + … + (n−1)) XP (same as the web). */
export function levelOf(xp: number) {
  let level = 1;
  let floor = 0;
  while (xp >= floor + level * 250) {
    floor += level * 250;
    level++;
  }
  return level;
}
