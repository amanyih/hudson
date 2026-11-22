import {
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma, Result } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { ProgressService } from '../progress/progress.service';
import { PaginationDto } from '../shared/types/pagination.dto';
import { CreateResultDto } from './dto/create-result.dto';
import { LeaderboardQueryDto } from './dto/leaderboard-query.dto';

export type LeaderboardEntry = {
  rank: number;
  userId: string;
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
  ) {}

  async create(dto: CreateResultDto, userId: string) {
    return this.prisma.$transaction(async tx => {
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

      const result = await tx.result.create({ data: { ...dto, userId } });
      const newBadges = await this.progress.refreshWithin(tx, userId);
      return { ...result, newBadges };
    });
  }

  findForUser(userId: string, { page, limit }: PaginationDto) {
    return this.prisma.result.findMany({
      where: { userId },
      orderBy: { createdAt: 'desc' },
      skip: page * limit,
      take: limit,
    });
  }

  /** Each user's single best result for the given test configuration. */
  async getLeaderboard(q: LeaderboardQueryDto): Promise<LeaderboardEntry[]> {
    const filters = [
      Prisma.sql`r."mode" = ${q.mode}`,
      Prisma.sql`r."submode" = ${q.submode}`,
      Prisma.sql`r."testLanguage" = ${q.language}`,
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
          COALESCE(NULLIF(ud."displayName", ''), 'Anonymous') AS "displayName",
          COALESCE(ud."avatar", '') AS "avatar"
        FROM "Result" r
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
    await this.findOwned(id, userId);
    await this.prisma.$transaction(async tx => {
      await tx.result.delete({ where: { id } });
      await this.progress.refreshWithin(tx, userId);
    });
    return { deleted: true };
  }
}
