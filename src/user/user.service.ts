import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { FriendStatus, Prisma, User } from '@prisma/client';
import { UpdatePreferencesDto } from './dto/preferences.dto';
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

  /**
   * Deletes everything Hudson keeps about a user. Their results, stats,
   * badges, friendships and notifications cascade; chat they wrote is
   * removed, analytics events are kept without the user. Races they hosted
   * that others took part in are handed to another racer instead of taking
   * those racers' results with them.
   */
  async remove(id: string): Promise<{ deleted: boolean }> {
    await this.findOne(id);
    await this.prisma.$transaction(async tx => {
      await tx.message.deleteMany({ where: { senderId: id } });
      await tx.growthEvent.updateMany({
        where: { userId: id },
        data: { userId: null },
      });
      const hosted = await tx.race.findMany({
        where: { userId: id },
        select: { id: true, participants: true },
      });
      for (const race of hosted) {
        const others = race.participants.filter(p => p !== id);
        if (others.length) {
          await tx.race.update({
            where: { id: race.id },
            data: { userId: others[0], participants: others },
          });
        }
      }
      await tx.$executeRaw`
        UPDATE "Race" SET
          "participants" = array_remove("participants", ${id}),
          "invitedUsers" = array_remove("invitedUsers", ${id})
        WHERE ${id} = ANY("participants") OR ${id} = ANY("invitedUsers")
      `;
      await tx.user.delete({ where: { id } });
    });
    return { deleted: true };
  }

  updatePreferences(id: string, dto: UpdatePreferencesDto) {
    return this.prisma.user.update({
      where: { id },
      data: {
        ...(dto.mutedNotifications
          ? { mutedNotifications: [...new Set(dto.mutedNotifications)] }
          : {}),
        ...(dto.allowGhost !== undefined ? { allowGhost: dto.allowGhost } : {}),
        ...(dto.tourDone !== undefined
          ? { tourDoneAt: dto.tourDone ? new Date() : null }
          : {}),
      },
      select: { mutedNotifications: true, allowGhost: true, tourDoneAt: true },
    });
  }

  /** Everything Hudson keeps about a user, for "Download my data". */
  async exportData(id: string) {
    const user = await this.prisma.user.findUnique({
      where: { id },
      select: {
        ...UserSelect,
        UserData: true,
        Config: true,
        Result: { orderBy: { createdAt: 'asc' } },
        RaceResult: {
          include: {
            race: { select: { name: true, language: true, createdAt: true } },
          },
        },
        Race: {
          select: { id: true, name: true, status: true, createdAt: true },
        },
        UserAchievement: {
          select: {
            createdAt: true,
            Badge: { select: { key: true, name: true } },
          },
        },
        KeyStats: true,
        BigramStats: true,
        LessonProgress: true,
        ExtensionResults: { orderBy: { typedAt: 'asc' } },
        ExtensionLinks: { select: { createdAt: true, lastUsedAt: true } },
        GrandPrixSignups: { select: { date: true, notifiedAt: true } },
        Notification: { orderBy: { createdAt: 'asc' } },
        FriendRequestsSent: {
          select: {
            status: true,
            createdAt: true,
            addressee: { select: { username: true } },
          },
        },
        FriendRequestsReceived: {
          select: {
            status: true,
            createdAt: true,
            requester: { select: { username: true } },
          },
        },
      },
    });
    if (!user) throw new NotFoundException('User not found');
    const [messages, events] = await Promise.all([
      this.prisma.message.findMany({
        where: { senderId: id },
        select: { raceId: true, content: true, createdAt: true },
        orderBy: { createdAt: 'asc' },
      }),
      this.prisma.growthEvent.findMany({
        where: { userId: id },
        select: { kind: true, raceId: true, createdAt: true },
        orderBy: { createdAt: 'asc' },
      }),
    ]);
    return {
      exportedAt: new Date().toISOString(),
      ...user,
      chatMessages: messages,
      usageEvents: events,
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
        verified: true,
        createdAt: true,
        // Race rating is public: it is on the rating board once placed.
        raceRating: true,
        ratedRaces: true,
        peakRating: true,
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
