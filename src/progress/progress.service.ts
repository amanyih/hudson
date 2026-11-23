import { Injectable } from '@nestjs/common';
import { Badge, NotificationType, Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';

type Tx = Prisma.TransactionClient;

export const XP = {
  practiceTest: 10,
  raceCompleted: 20,
  raceWin: 50,
} as const;

type Totals = {
  bestWpm: number;
  hasAccurateTest: boolean;
  tests: number;
  timeSpentMs: number;
  racesCompleted: number;
  raceWins: number;
};

/** Badge key → rule. Keys match src/badge/badge.definitions.ts. */
const BADGE_RULES: Record<string, (t: Totals) => boolean> = {
  practice_50_wpm: t => t.bestWpm >= 50,
  practice_100_wpm: t => t.bestWpm >= 100,
  practice_95_accuracy: t => t.hasAccurateTest,
  practice_10_tests: t => t.tests >= 10,
  practice_60_minutes: t => t.timeSpentMs >= 60 * 60 * 1000,
  race_first_win: t => t.raceWins >= 1,
  race_5_wins: t => t.raceWins >= 5,
};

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

    const earnedKeys = Object.entries(BADGE_RULES)
      .filter(([, rule]) => rule(totals))
      .map(([key]) => key);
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
    await tx.userData.upsert({
      where: { userId },
      create: { userId, ...stats },
      update: stats,
    });

    return newBadges;
  }

  private async totals(tx: Tx, userId: string): Promise<Totals> {
    const [practice, accurate, racesCompleted, raceWins] = await Promise.all([
      tx.result.aggregate({
        where: { userId },
        _max: { wpm: true },
        _sum: { duration: true },
        _count: { id: true },
      }),
      tx.result.count({ where: { userId, accuracy: { gte: 95 } } }),
      tx.raceResult.count({ where: { userId, completionTime: { not: null } } }),
      tx.raceResult.count({ where: { userId, isWinner: true } }),
    ]);

    return {
      bestWpm: practice._max.wpm ?? 0,
      hasAccurateTest: accurate > 0,
      tests: practice._count.id,
      timeSpentMs: practice._sum.duration ?? 0,
      racesCompleted,
      raceWins,
    };
  }
}
