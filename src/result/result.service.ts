import {
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma, Result } from '@prisma/client';
import { NotificationService } from '../notification/notification.service';
import { PrismaService } from '../prisma/prisma.service';
import { ProgressService } from '../progress/progress.service';
import { StatMap } from '../shared/validators/stat-map';
import { KeyStatsService } from '../stats/key-stats.service';
import { PaginationDto } from '../shared/types/pagination.dto';
import { CreateResultDto } from './dto/create-result.dto';
import { LeaderboardQueryDto } from './dto/leaderboard-query.dto';

export type LeaderboardEntry = {
  rank: number;
  userId: string;
  username: string;
  displayName: string;
  avatar: string;
  wpm: number;
  rawWpm: number;
  accuracy: number;
  createdAt: Date;
};

@Injectable()
export class ResultService {
  constructor(
    private prisma: PrismaService,
    private progress: ProgressService,
    private keyStats: KeyStatsService,
    private notifications: NotificationService,
  ) {}

  async create(dto: CreateResultDto, userId: string) {
    const saved = await this.prisma.$transaction(async tx => {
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
          userId,
        },
      });
      await this.keyStats.apply(
        tx,
        userId,
        dto.testLanguage,
        keyStats,
        bigramStats,
      );
      const newBadges = await this.progress.refreshWithin(tx, userId);
      return { ...result, newBadges };
    });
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
      WHERE r."userId" = ${userId} AND r."kind" IN ('free', 'adaptive')
      ORDER BY r."mode", r."submode", r."testLanguage", r."wpm" DESC, r."createdAt" ASC
    `;
  }

  /** Each user's single best result for the given test configuration. */
  async getLeaderboard(q: LeaderboardQueryDto): Promise<LeaderboardEntry[]> {
    const filters = [
      Prisma.sql`r."mode" = ${q.mode}`,
      Prisma.sql`r."submode" = ${q.submode}`,
      Prisma.sql`r."testLanguage" = ${q.language}`,
      Prisma.sql`r."kind" IN ('free', 'adaptive')`,
    ];
    if (q.punctuation !== undefined) {
      filters.push(Prisma.sql`r."punctuation" = ${q.punctuation}`);
    }
    if (q.numbers !== undefined) {
      filters.push(Prisma.sql`r."numbers" = ${q.numbers}`);
    }

    const rows = await this.prisma.$queryRaw<Omit<LeaderboardEntry, 'rank'>[]>`
      SELECT best.* FROM (
        SELECT DISTINCT ON (r."userId")
          r."userId", r."wpm", r."rawWpm", r."accuracy", r."createdAt",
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
      );
      await this.progress.refreshWithin(tx, userId);
    });
    return { deleted: true };
  }
}
