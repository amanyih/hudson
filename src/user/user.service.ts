import { Injectable, NotFoundException } from '@nestjs/common';
import { UpdateUserDto } from './dto/update-user.dto';
import { PrismaService } from '../prisma/prisma.service';
import { PaginationDto } from '../shared/types/pagination.dto';
import { User } from '@prisma/client';
import { UserSelect } from './dto/user.response.dto';

@Injectable()
export class UserService {
  constructor(private prisma: PrismaService) {}

  async findAll(pagination: PaginationDto): Promise<User[]> {
    const { page, limit } = pagination;
    const take = limit;
    const skip = page * limit;
    return this.prisma.user.findMany({
      take,
      skip,
      select: UserSelect,
    });
  }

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

  async update(id: string, updateUserDto: UpdateUserDto) {
    await this.findOne(id);

    const user = await this.prisma.user.update({
      where: {
        id,
      },
      data: updateUserDto,
      select: UserSelect,
    });

    return user;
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

  async findByEmail(email: string): Promise<User> {
    return this.prisma.user.findFirst({
      where: {
        email,
      },
      select: UserSelect,
    });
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
}
