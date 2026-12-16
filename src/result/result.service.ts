import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { telemetry } from '../telemetry/metrics';
import { Prisma, Result } from '@prisma/client';
import { NotificationService } from '../notification/notification.service';
import { PrismaService } from '../prisma/prisma.service';
import { ProgressService } from '../progress/progress.service';
import { StatMap } from '../shared/validators/stat-map';
import { KeyStatsService } from '../stats/key-stats.service';
import { PaginationDto } from '../shared/types/pagination.dto';
import { CreateResultDto } from './dto/create-result.dto';
import { LeaderboardQueryDto } from './dto/leaderboard-query.dto';
import { periodEnd, periodStart } from './period';
import { publicTypist, rankedResult } from './ranked';
import { DailyService } from '../daily/daily.service';
import { checkPlausibility } from './result-plausibility';
import { PUBLIC_CACHE_MS, TtlCache } from '../shared/cache/ttl-cache';
import { retryWhenBusy } from '../prisma/busy-retry';

export type LeaderboardEntry = {
  rank: number;
  userId: string;
  username: string;
  displayName: string;
  avatar: string;
  wpm: number;
  rawWpm: number;
  accuracy: number;
  consistency: number;
  xp: number;
  createdAt: Date;
};

@Injectable()
export class ResultService {
  /** Public boards, the same for everyone: reused for PUBLIC_CACHE_MS. */
  private readonly boards: TtlCache<LeaderboardEntry[]>;
  /** Each board's per-typist bests, fastest first (for summaries and ranks). */
  private readonly bests: TtlCache<number[]>;

  constructor(
    private prisma: PrismaService,
    private progress: ProgressService,
    private keyStats: KeyStatsService,
    private notifications: NotificationService,
    private daily: DailyService,
    @Inject(PUBLIC_CACHE_MS) publicCacheMs: number,
  ) {
    this.boards = new TtlCache(publicCacheMs);
    this.bests = new TtlCache(publicCacheMs);
  }

  async create(
    dto: CreateResultDto,
    userId: string,
    { guest = false }: { guest?: boolean } = {},
  ) {
    if (dto.kind === 'daily') {
      await this.daily.checkResult(dto.dailyId, dto.mode, dto.submode);
      if (!guest) await this.daily.recordPlay(userId, dto.dailyId);
    } else {
      delete dto.dailyId;
    }
    const verdict = checkPlausibility(dto);
    if (verdict.rejected) {
      telemetry.resultRejected(verdict.rejected);
      throw new BadRequestException(
        `Result rejected as implausible: ${verdict.rejected}`,
      );
    }
    // A burst can leave no free connection; the save then never started and
    // is tried again rather than failing.
    const saved = await retryWhenBusy(() =>
      this.prisma.$transaction(async tx => {
        if (dto.attemptId) {
          const existing = await tx.result.findUnique({
            where: { attemptId: dto.attemptId },
          });
          if (existing) {
            if (existing.userId !== userId) {
              throw new ForbiddenException('Attempt belongs to another user');
            }
            return { ...existing, newBadges: [] };
          }
        }

        const { charStats, keyStats, bigramStats, ...fields } = dto;
        const result = await tx.result.create({
          data: {
            ...fields,
            charStats: charStats ? { ...charStats } : undefined,
            keyStats: keyStats ?? undefined,
            bigramStats: bigramStats ?? undefined,
            flagged: verdict.flag !== null,
            flagReason: verdict.flag,
            userId,
          },
        });
        // A guest's key stats stay in their browser until they sign up (and are
        // merged then), and guests have no progress: only the result is kept.
        if (guest) return { ...result, newBadges: [] };
        await this.keyStats.apply(
          tx,
          userId,
          dto.testLanguage,
          keyStats,
          bigramStats,
        );
        const newBadges = await this.progress.refreshWithin(tx, userId);
        return { ...result, newBadges };
      }),
    );
    telemetry.resultSaved(dto.kind ?? 'free', guest);
    if (verdict.flag) telemetry.resultFlagged(verdict.flag);
    if (saved.newBadges.length) this.notifications.ping([userId]);
    return saved;
  }

  findForUser(userId: string, { page, limit }: PaginationDto) {
    return this.prisma.result.findMany({
      where: { userId },
      orderBy: { createdAt: 'desc' },
      skip: page * limit,
      take: limit,
    });
  }

  personalBests(userId: string) {
    return this.prisma.$queryRaw<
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
  }

  /** Each user's single best result for the given test configuration. */
  private leaderboardFilters(q: LeaderboardQueryDto) {
    const filters = [
      Prisma.sql`r."mode" = ${q.mode}`,
      Prisma.sql`r."submode" = ${q.submode}`,
      Prisma.sql`r."testLanguage" = ${q.language}`,
      rankedResult(),
      // Guests and unverified accounts aren't ranked.
      publicTypist(),
    ];
    if (q.punctuation !== undefined) {
      filters.push(Prisma.sql`r."punctuation" = ${q.punctuation}`);
    }
    if (q.numbers !== undefined) {
      filters.push(Prisma.sql`r."numbers" = ${q.numbers}`);
    }
    if (q.period === 'month' || q.period === 'week') {
      filters.push(
        Prisma.sql`r."createdAt" >= ${periodStart(q.period, new Date())}`,
      );
    }
    return filters;
  }

  /** One board: its filters as a cache key. */
  private boardKey(q: LeaderboardQueryDto) {
    // The period's start is part of the key, so a new week starts a new board.
    const start =
      q.period && q.period !== 'all'
        ? periodStart(q.period, new Date()).toISOString()
        : 'all';
    return [
      q.mode,
      q.submode,
      q.language,
      q.punctuation,
      q.numbers,
      start,
    ].join('|');
  }

  /**
   * The top of a board. Served from a short cache: a new best shows up
   * within PUBLIC_CACHE_MS.
   */
  getLeaderboard(q: LeaderboardQueryDto): Promise<LeaderboardEntry[]> {
    return this.boards.get(`${this.boardKey(q)}|${q.limit}`, () =>
      this.loadLeaderboard(q),
    );
  }

  private async loadLeaderboard(
    q: LeaderboardQueryDto,
  ): Promise<LeaderboardEntry[]> {
    const filters = this.leaderboardFilters(q);
    const rows = await this.prisma.$queryRaw<Omit<LeaderboardEntry, 'rank'>[]>`
      SELECT best.* FROM (
        SELECT DISTINCT ON (r."userId")
          r."userId", r."wpm", r."rawWpm", r."accuracy", r."consistency", r."createdAt",
          COALESCE(ud."xp", 0) AS "xp",
          u."username",
          COALESCE(NULLIF(ud."displayName", ''), u."username") AS "displayName",
          COALESCE(ud."avatar", '') AS "avatar"
        FROM "Result" r
        JOIN "User" u ON u."id" = r."userId"
        LEFT JOIN "UserData" ud ON ud."userId" = r."userId"
        WHERE ${Prisma.join(filters, ' AND ')}
        ORDER BY r."userId", r."wpm" DESC, r."accuracy" DESC, r."createdAt" ASC
      ) best
      ORDER BY best."wpm" DESC, best."accuracy" DESC, best."createdAt" ASC
      LIMIT ${q.limit}
    `;

    return rows.map((row, index) => ({ rank: index + 1, ...row }));
  }

  /** Every typist's best on a board, fastest first (cached like the board). */
  private boardBests(q: LeaderboardQueryDto): Promise<number[]> {
    return this.bests.get(this.boardKey(q), async () => {
      const rows = await this.prisma.$queryRaw<{ wpm: number }[]>`
        SELECT MAX(r."wpm") AS "wpm"
        FROM "Result" r WHERE ${Prisma.join(this.leaderboardFilters(q), ' AND ')}
        GROUP BY r."userId"
        ORDER BY 1 DESC
      `;
      return rows.map(r => r.wpm);
    });
  }

  /**
   * Board summary for the same filters: how many typists are on it, the
   * median of their bests, and (signed in) your own rank and best.
   */
  async leaderboardSummary(q: LeaderboardQueryDto, userId?: string) {
    const bests = await this.boardBests(q);
    let me: {
      rank: number;
      wpm: number;
      accuracy: number;
      createdAt: Date;
    } | null = null;
    if (userId) {
      // Your own best is always fresh; others' come from the cached board.
      const [mine] = await this.prisma.$queryRaw<
        { wpm: number; accuracy: number; createdAt: Date }[]
      >`
        SELECT r."wpm", r."accuracy", r."createdAt" FROM "Result" r
        WHERE ${Prisma.join(this.leaderboardFilters(q), ' AND ')} AND r."userId" = ${userId}
        ORDER BY r."wpm" DESC, r."accuracy" DESC, r."createdAt" ASC LIMIT 1
      `;
      if (mine) me = { rank: countFaster(bests, mine.wpm) + 1, ...mine };
    }
    return {
      // A brand-new typist may not be in the cached board yet.
      typists: Math.max(bests.length, me?.rank ?? 0),
      median: bests.length ? Math.round(median(bests)) : null,
      top: bests[0] ?? null,
      me,
      // Weekly and monthly boards start over when this passes.
      endsAt:
        q.period === 'month' || q.period === 'week'
          ? periodEnd(q.period, new Date())
          : null,
    };
  }

  /**
   * A daily run on a share: the day, and if it was the typist's first run
   * (the one that counts), where it placed, plus their daily streak.
   */
  private async dailyContext(result: Result) {
    const [daily, first] = await Promise.all([
      this.prisma.dailyChallenge.findUnique({
        where: { id: result.dailyId },
        select: { date: true, language: true },
      }),
      this.prisma.result.findFirst({
        where: { dailyId: result.dailyId, userId: result.userId },
        orderBy: { createdAt: 'asc' },
        select: { id: true },
      }),
    ]);
    if (!daily) return null;
    const counted = first?.id === result.id;
    const [standing, streak] = await Promise.all([
      this.daily.standing(result.dailyId, result.userId),
      this.daily.streak(result.userId),
    ]);
    return {
      date: daily.date,
      language: daily.language,
      counted,
      rank: counted ? standing.rank : null,
      entrants: standing.entrants,
      streak: streak.current,
    };
  }

  async share(id: string, userId: string) {
    await this.findOwned(id, userId);
    await this.prisma.result.update({ where: { id }, data: { shared: true } });
    return { id, shared: true };
  }

  /**
   * A shared result for anyone with the link: the result, who typed it and
   * whether it's their best for that test.
   */
  async findShared(id: string) {
    const result = await this.prisma.result.findUnique({
      where: { id },
      include: {
        User: {
          select: {
            username: true,
            isGuest: true,
            UserData: { select: { displayName: true, avatar: true } },
          },
        },
      },
    });
    if (!result || !result.shared) {
      throw new NotFoundException('Result not found');
    }
    const faster = await this.prisma.result.count({
      where: {
        userId: result.userId,
        id: { not: id },
        mode: result.mode,
        submode: result.submode,
        testLanguage: result.testLanguage,
        punctuation: result.punctuation,
        numbers: result.numbers,
        wpm: { gte: result.wpm },
      },
    });
    // Everything about the test; nothing that identifies the account beyond
    // its public name.
    const { User: owner, ...rest } = result;
    const shared: Partial<typeof rest> = { ...rest };
    delete shared.userId;
    delete shared.attemptId;
    return {
      ...shared,
      daily: result.dailyId ? await this.dailyContext(result) : null,
      best: faster === 0,
      by: {
        displayName:
          owner.UserData?.displayName || owner.username || 'A typist',
        username: owner.isGuest ? null : owner.username,
        avatar: owner.UserData?.avatar ?? '',
        guest: owner.isGuest,
      },
    };
  }

  async findOwned(id: string, userId: string): Promise<Result> {
    const result = await this.prisma.result.findUnique({ where: { id } });
    if (!result || result.userId !== userId) {
      throw new NotFoundException('Result not found');
    }
    return result;
  }

  async remove(id: string, userId: string) {
    const result = await this.findOwned(id, userId);
    await this.prisma.$transaction(async tx => {
      await tx.result.delete({ where: { id } });
      await this.keyStats.apply(
        tx,
        userId,
        result.testLanguage,
        result.keyStats as StatMap | null,
        result.bigramStats as StatMap | null,
        -1,
        result.createdAt,
      );
      await this.progress.refreshWithin(tx, userId);
    });
    return { deleted: true };
  }
}

/** How many of `fastestFirst` are faster than `wpm` (binary search). */
export function countFaster(fastestFirst: number[], wpm: number) {
  let lo = 0;
  let hi = fastestFirst.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (fastestFirst[mid] > wpm) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/** The median, as Postgres' percentile_cont(0.5) computes it. */
export function median(sorted: number[]) {
  const middle = (sorted.length - 1) / 2;
  const low = sorted[Math.floor(middle)];
  const high = sorted[Math.ceil(middle)];
  return low + (high - low) * (middle - Math.floor(middle));
}
