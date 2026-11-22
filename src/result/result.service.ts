import {
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { CreateResultDto } from './dto/create-result.dto';
import { UpdateResultDto } from './dto/update-result.dto';
import { PrismaService } from '../prisma/prisma.service';
import { Prisma } from '@prisma/client';
import { PaginationDto } from '../shared/types/pagination.dto';
import { Result } from '@prisma/client';

@Injectable()
export class ResultService {
  constructor(private prisma: PrismaService) {}

  async create(
    createResultDto: CreateResultDto,
    userId: string,
  ): Promise<Result> {
    return this.prisma.$transaction(async tx => {
      if (createResultDto.attemptId) {
        const existing = await tx.result.findUnique({
          where: { attemptId: createResultDto.attemptId },
        });

        if (existing) {
          if (existing.userId !== userId) {
            throw new ForbiddenException('Attempt belongs to another user');
          }

          return existing;
        }
      }

      const result = await tx.result.create({
        data: {
          ...createResultDto,
          userId,
        },
      });

      const aggregate = await tx.result.aggregate({
        where: { userId },
        _max: { wpm: true },
        _sum: { duration: true },
        _count: { id: true },
      });

      await tx.userData.upsert({
        where: { userId },
        create: {
          userId,
          personalBest: aggregate._max.wpm || 0,
          completedTests: aggregate._count.id,
          timeSpent: aggregate._sum.duration || 0,
          xp: aggregate._count.id * 10,
        },
        update: {
          personalBest: aggregate._max.wpm || 0,
          completedTests: aggregate._count.id,
          timeSpent: aggregate._sum.duration || 0,
          xp: {
            increment: 10,
          },
        },
      });

      await this.awardAchievements(tx, userId);

      return result;
    });
  }

  async findAll(paginationDto: PaginationDto): Promise<Result[]> {
    const { page, limit } = paginationDto;
    const results = await this.prisma.result.findMany({
      skip: page * limit,
      take: limit,
    });

    return results;
  }

  async findForUser(userId: string, paginationDto: PaginationDto) {
    const { page, limit } = paginationDto;

    return this.prisma.result.findMany({
      where: { userId },
      orderBy: { createdAt: 'desc' },
      skip: page * limit,
      take: limit,
    });
  }

  async getLeaderboard(filters: {
    mode?: string;
    submode?: number;
    language?: string;
    punctuation?: boolean;
    numbers?: boolean;
    limit?: number;
  }) {
    const rows = await this.prisma.result.findMany({
      where: {
        mode: filters.mode,
        submode: filters.submode,
        testLanguage: filters.language,
        punctuation: filters.punctuation,
        numbers: filters.numbers,
      },
      include: {
        User: {
          select: {
            id: true,
            UserData: {
              select: {
                displayName: true,
                avatar: true,
              },
            },
          },
        },
      },
      orderBy: [{ wpm: 'desc' }, { accuracy: 'desc' }, { createdAt: 'asc' }],
      take: Math.min(filters.limit || 50, 100),
    });

    const bestByUser = new Map<string, (typeof rows)[number]>();

    for (const row of rows) {
      if (!bestByUser.has(row.userId)) {
        bestByUser.set(row.userId, row);
      }
    }

    return Array.from(bestByUser.values()).map((row, index) => ({
      rank: index + 1,
      userId: row.userId,
      displayName: row.User.UserData?.displayName || 'Anonymous',
      avatar: row.User.UserData?.avatar || '',
      wpm: row.wpm,
      rawWpm: row.rawWpm,
      accuracy: row.accuracy,
      createdAt: row.createdAt,
    }));
  }

  async findOne(id: string): Promise<Result> {
    const result = await this.prisma.result.findUnique({
      where: {
        id,
      },
    });

    if (!result) {
      throw new NotFoundException(`Result with id ${id} not found`);
    }

    return result;
  }

  async update(id: string, updateResultDto: UpdateResultDto): Promise<Result> {
    await this.findOne(id);

    const result = await this.prisma.result.update({
      where: {
        id,
      },
      data: updateResultDto,
    });

    return result;
  }

  async remove(id: string): Promise<boolean> {
    await this.findOne(id);

    await this.prisma.result.delete({
      where: {
        id,
      },
    });

    return true;
  }

  private async awardAchievements(tx: PrismaTransaction, userId: string) {
    const userData = await tx.userData.findUnique({
      where: { userId },
    });
    const topResult = await tx.result.findFirst({
      where: { userId },
      orderBy: { wpm: 'desc' },
    });
    const accuracyResult = await tx.result.findFirst({
      where: { userId, accuracy: { gte: 95 } },
    });

    const earnedKeys = new Set<string>();

    if ((topResult?.wpm || 0) >= 50) {
      earnedKeys.add('practice_50_wpm');
    }
    if (accuracyResult) {
      earnedKeys.add('practice_95_accuracy');
    }
    if ((userData?.completedTests || 0) >= 10) {
      earnedKeys.add('practice_10_tests');
    }
    if ((userData?.timeSpent || 0) >= 60 * 60 * 1000) {
      earnedKeys.add('practice_60_minutes');
    }

    const badges = await tx.badge.findMany({
      where: { key: { in: Array.from(earnedKeys) } },
    });

    for (const badge of badges) {
      await tx.userAchievement.upsert({
        where: {
          userId_badgeId: {
            userId,
            badgeId: badge.id,
          },
        },
        create: {
          userId,
          badgeId: badge.id,
        },
        update: {},
      });
    }
  }
}

type PrismaTransaction = Prisma.TransactionClient;
