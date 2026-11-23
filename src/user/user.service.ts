import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { FriendStatus, Prisma, User } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { UserSelect } from './dto/user.response.dto';
import { isValidUsername, normalizeUsername } from './username';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type PlayerSummary = {
  id: string;
  username: string;
  displayName: string;
  avatar: string;
};

export const PlayerSelect = {
  id: true,
  username: true,
  UserData: { select: { displayName: true, avatar: true } },
} satisfies Prisma.UserSelect;

export function toPlayer(user: {
  id: string;
  username: string;
  UserData: { displayName: string; avatar: string } | null;
}): PlayerSummary {
  return {
    id: user.id,
    username: user.username,
    displayName: user.UserData?.displayName || user.username,
    avatar: user.UserData?.avatar || '',
  };
}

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

  async getPublicProfile(handle: string) {
    const where: Prisma.UserWhereUniqueInput = UUID.test(handle)
      ? { id: handle }
      : { username: normalizeUsername(handle) };
    const user = await this.prisma.user.findFirst({
      where: { ...where, isGuest: false },
      select: {
        id: true,
        username: true,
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

  async usernameAvailable(raw: string, userId: string) {
    const username = normalizeUsername(raw);
    if (!isValidUsername(username)) {
      return { username, valid: false, available: false };
    }
    const owner = await this.prisma.user.findUnique({
      where: { username },
      select: { id: true },
    });
    return {
      username,
      valid: true,
      available: !owner || owner.id === userId,
    };
  }

  async updateUsername(userId: string, raw: string) {
    const username = normalizeUsername(raw);
    if (!isValidUsername(username)) {
      throw new BadRequestException('That username is not allowed');
    }
    try {
      return await this.prisma.user.update({
        where: { id: userId },
        data: { username },
        select: { id: true, username: true },
      });
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        throw new ConflictException('That username is taken');
      }
      throw error;
    }
  }

  async inviteSearch(userId: string, q: string, limit: number) {
    const query = q.toLowerCase();
    const friendships = await this.prisma.friendship.findMany({
      where: {
        status: FriendStatus.ACCEPTED,
        OR: [{ requesterId: userId }, { addresseeId: userId }],
      },
      select: {
        requester: { select: PlayerSelect },
        addressee: { select: PlayerSelect },
      },
    });
    const friends = friendships
      .map(f => toPlayer(f.requester.id === userId ? f.addressee : f.requester))
      .filter(
        p =>
          !query ||
          p.username.startsWith(query) ||
          p.displayName.toLowerCase().startsWith(query),
      )
      .sort((a, b) => a.username.localeCompare(b.username))
      .slice(0, limit);

    let exact: PlayerSummary | null = null;
    const username = normalizeUsername(q);
    if (
      isValidUsername(username) &&
      !friends.some(f => f.username === username)
    ) {
      const user = await this.prisma.user.findFirst({
        where: { username, isGuest: false },
        select: PlayerSelect,
      });
      if (user && user.id !== userId) exact = toPlayer(user);
    }
    return { friends, exact };
  }
}
