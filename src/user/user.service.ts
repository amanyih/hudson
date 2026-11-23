import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { User } from '@prisma/client';
import { UserSelect } from './dto/user.response.dto';

@Injectable()
export class UserService {
  constructor(private prisma: PrismaService) {}

  async findOne(id: string) {
    const existingUser = await this.prisma.user.findFirst({
      where: {
        id,
      },
      select: UserSelect,
    });

    if (!existingUser) {
      throw new NotFoundException('User not found');
    }

    return existingUser;
  }

  async remove(id: string): Promise<{ deleted: boolean }> {
    await this.findOne(id);

    await this.prisma.user.delete({
      where: {
        id,
      },
    });

    return {
      deleted: true,
    };
  }

  async getMe(id: string): Promise<User> {
    const user = await this.prisma.user.findUnique({
      where: {
        id,
      },
      select: {
        ...UserSelect,
        Config: true,
        UserData: {
          select: {
            xp: true,
            bio: true,
            timeSpent: true,
            avatar: true,
            displayName: true,
            personalBest: true,
            completedTests: true,
          },
        },
        UserAchievement: {
          include: {
            Badge: true,
          },
          orderBy: {
            createdAt: 'desc',
          },
        },
      },
    });

    if (!user) {
      throw new NotFoundException('User not found');
    }

    return user;
  }

  async getPublicProfile(id: string) {
    const user = await this.prisma.user.findUnique({
      where: { id },
      select: {
        id: true,
        createdAt: true,
        UserData: {
          select: {
            displayName: true,
            avatar: true,
            bio: true,
            xp: true,
            personalBest: true,
            completedTests: true,
            timeSpent: true,
          },
        },
        UserAchievement: {
          include: {
            Badge: true,
          },
          orderBy: {
            createdAt: 'desc',
          },
        },
      },
    });

    if (!user) {
      throw new NotFoundException('User not found');
    }

    return user;
  }

  /** Case-insensitive display-name search, excluding the caller. */
  search(q: string, limit: number, excludeUserId: string) {
    return this.prisma.userData
      .findMany({
        where: {
          displayName: { contains: q, mode: 'insensitive' },
          userId: { not: excludeUserId },
        },
        select: { userId: true, displayName: true, avatar: true },
        orderBy: { displayName: 'asc' },
        take: limit,
      })
      .then(rows =>
        rows.map(row => ({
          id: row.userId,
          displayName: row.displayName,
          avatar: row.avatar,
        })),
      );
  }
}
