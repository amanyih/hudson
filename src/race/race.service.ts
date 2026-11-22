import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { CreateRaceDto } from './dto/create-race.dto';
import { NotificationType, Race, RaceResult, RaceStatus } from '@prisma/client';
import { PaginationDto } from '../shared/types/pagination.dto';
import { UpdateRaceDto } from './dto/update-race.dto';
import { RaceResultService } from '../race-result/race-result.service';
import { EndRaceDto } from './dto/end-race.dto';
import { NotificationService } from '../notification/notification.service';

@Injectable()
export class RaceService {
  constructor(
    private prisma: PrismaService,
    private raceResultService: RaceResultService,
    private notificationService: NotificationService,
  ) {}

  async create(data: CreateRaceDto, userId: string): Promise<Race> {
    const invitedUsers = data.invitedUsers || [];
    const text = this.generateRaceText(data.subMode);
    const race = await this.prisma.race.create({
      data: {
        ...data,
        text,
        startTime: data.startTime || new Date(Date.now() + 5000),
        participants: [userId],
        invitedUsers,
        userId,
      },
    });

    await Promise.all(
      invitedUsers.map(invitedUserId =>
        this.notificationService.create({
          userId: invitedUserId,
          title: 'Race invitation',
          description: `You were invited to ${race.name}.`,
          type: NotificationType.INFO,
          targetUrl: `/typing/race/${race.id}`,
        }),
      ),
    );

    return race;
  }

  async findAll(pagination: PaginationDto, userId: string): Promise<Race[]> {
    const { page, limit } = pagination;

    const races = await this.prisma.race.findMany({
      where: {
        OR: [
          {
            isPublic: true,
          },
          {
            invitedUsers: {
              has: userId,
            },
          },
          {
            userId,
          },
        ],
      },
      skip: page * limit,
      take: limit,
    });

    return races;
  }

  async findOne(id: string): Promise<Race> {
    const race = await this.prisma.race.findUnique({
      where: {
        id,
      },
      include: {
        RaceResult: true,
        chatMessages: true,
        User: {
          select: {
            id: true,
            UserData: {
              select: {
                avatar: true,
                displayName: true,
              },
            },
          },
        },
      },
    });

    if (!race) {
      throw new NotFoundException(`Race with id ${id} not found`);
    }
    return race;
  }

  async findOneForUser(id: string, userId: string): Promise<Race> {
    const race = await this.findOne(id);

    if (!this.canViewRace(race, userId)) {
      throw new ForbiddenException('You cannot access this race');
    }

    return race;
  }

  async update(id: string, data: UpdateRaceDto, userId: string): Promise<Race> {
    const race = await this.findOne(id);

    if (race.userId !== userId) {
      throw new ForbiddenException('Only the host can update this race');
    }

    const updatedRace = await this.prisma.race.update({
      where: {
        id,
      },
      data,
    });
    return updatedRace;
  }

  async remove(id: string, userId: string): Promise<boolean> {
    const race = await this.findOne(id);

    if (race.userId !== userId) {
      throw new ForbiddenException('Only the host can delete this race');
    }

    await this.prisma.race.delete({
      where: {
        id,
      },
    });

    return true;
  }

  async joinRace(userId: string, raceId: string): Promise<Race> {
    return this.prisma.$transaction(async tx => {
      const race = await tx.race.findUnique({ where: { id: raceId } });

      if (!race) {
        throw new NotFoundException(`Race with id ${raceId} not found`);
      }

      if (!this.canViewRace(race, userId)) {
        throw new ForbiddenException('You cannot join this race');
      }

      if (race.status !== RaceStatus.WAITING) {
        throw new BadRequestException('Race has already started');
      }

      const participants = Array.from(new Set([...race.participants, userId]));

      return tx.race.update({
        where: { id: raceId },
        data: { participants },
      });
    });
  }

  async startRace(id: string, userId: string): Promise<Race> {
    const race = await this.findOne(id);

    if (race.userId !== userId) {
      throw new ForbiddenException('Only the host can start this race');
    }

    if (race.participants.length < 2) {
      throw new BadRequestException('At least two participants are required');
    }

    const startedAt = new Date(Date.now() + 5000);

    const updatedRace = await this.prisma.race.update({
      where: { id },
      data: { startedAt, startTime: startedAt, status: RaceStatus.COUNTDOWN },
    });

    return updatedRace;
  }

  async extendStartTime(
    id: string,
    duration: number,
    userId: string,
  ): Promise<Race> {
    const race = await this.findOne(id);

    if (race.userId !== userId) {
      throw new ForbiddenException('Only the host can extend this race');
    }

    const startTime = new Date(race.startTime.getTime() + duration);

    const updatedRace = this.prisma.race.update({
      where: { id },
      data: { startTime },
    });

    return updatedRace;
  }

  async endRace(payload: EndRaceDto, userId: string): Promise<RaceResult[]> {
    const race = await this.findOne(payload.raceId);

    if (!race.participants.includes(userId)) {
      throw new ForbiddenException('You are not in this race');
    }

    if (new Date() < race.startTime || race.status === RaceStatus.WAITING) {
      throw new Error("Race hasn't started yet");
    }

    if (payload.typedText.trim() !== race.text.trim()) {
      throw new BadRequestException('Completed text does not match race text');
    }

    const result = await this.raceResultService.create({
      userId,
      raceId: payload.raceId,
      accuracy: payload.accuracy || 0,
      completionTime:
        payload.completionTime || Date.now() - race.startTime.getTime(),
      wordsTyped: payload.wordsTyped,
      rank: 0,
      isWinner: false,
    });

    const results = await this.finalizeRaceIfReady(payload.raceId);

    return results.length ? results : [result];
  }

  async getRaceLeaderboard(limit = 50) {
    const users = await this.prisma.user.findMany({
      select: {
        id: true,
        UserData: {
          select: {
            displayName: true,
            avatar: true,
          },
        },
        RaceResult: true,
      },
    });

    return users
      .map(user => ({
        userId: user.id,
        displayName: user.UserData?.displayName || 'Anonymous',
        avatar: user.UserData?.avatar || '',
        wins: user.RaceResult.filter(result => result.isWinner).length,
        completedRaces: user.RaceResult.filter(
          result => result.completionTime !== null,
        ).length,
      }))
      .sort((a, b) => {
        if (b.wins !== a.wins) {
          return b.wins - a.wins;
        }
        if (b.completedRaces !== a.completedRaces) {
          return b.completedRaces - a.completedRaces;
        }
        return a.userId.localeCompare(b.userId);
      })
      .slice(0, Math.min(limit, 100))
      .map((entry, index) => ({ ...entry, rank: index + 1 }));
  }

  async getMessages(raceId: string, userId: string) {
    await this.findOneForUser(raceId, userId);

    return this.prisma.message.findMany({
      where: { raceId },
      orderBy: { createdAt: 'asc' },
      take: 100,
    });
  }

  async createMessage(raceId: string, userId: string, content: string) {
    const race = await this.findOneForUser(raceId, userId);

    if (!race.participants.includes(userId)) {
      throw new ForbiddenException('Only race participants can chat');
    }

    if (!content || content.trim().length === 0 || content.length > 500) {
      throw new BadRequestException(
        'Message must be between 1 and 500 characters',
      );
    }

    const message = await this.prisma.message.create({
      data: {
        raceId,
        senderId: userId,
        content: content.trim(),
      },
    });

    return message;
  }

  private async finalizeRaceIfReady(raceId: string) {
    return this.prisma.$transaction(async tx => {
      const race = await tx.race.findUnique({ where: { id: raceId } });

      if (!race) {
        throw new NotFoundException(`Race with id ${raceId} not found`);
      }

      const existingResults = await tx.raceResult.findMany({
        where: { raceId },
        orderBy: [{ completionTime: 'asc' }, { id: 'asc' }],
      });

      if (existingResults.length < race.participants.length) {
        return [];
      }

      const ranked = await Promise.all(
        existingResults.map((result, index) =>
          tx.raceResult.update({
            where: { id: result.id },
            data: {
              rank: index + 1,
              isWinner: index === 0,
            },
          }),
        ),
      );

      await tx.race.update({
        where: { id: raceId },
        data: {
          isFinished: true,
          status: RaceStatus.FINISHED,
        },
      });

      const winner = ranked[0];

      if (winner) {
        const badge = await tx.badge.findUnique({
          where: { key: 'race_first_win' },
        });

        if (badge) {
          await tx.userAchievement.upsert({
            where: {
              userId_badgeId: {
                userId: winner.userId,
                badgeId: badge.id,
              },
            },
            create: {
              userId: winner.userId,
              badgeId: badge.id,
            },
            update: {},
          });
        }
      }

      return ranked;
    });
  }

  private canViewRace(race: Race, userId: string) {
    return (
      race.isPublic ||
      race.userId === userId ||
      race.participants.includes(userId) ||
      race.invitedUsers.includes(userId)
    );
  }

  private generateRaceText(wordCount: number) {
    const dictionary = [
      'speed',
      'focus',
      'track',
      'typing',
      'finish',
      'precision',
      'momentum',
      'keyboard',
      'signal',
      'engine',
      'practice',
      'victory',
      'steady',
      'racer',
      'lap',
      'syntax',
      'launch',
      'rhythm',
      'swift',
      'sharp',
    ];

    return Array.from({ length: wordCount }, (_, index) => {
      return dictionary[index % dictionary.length];
    }).join(' ');
  }
}
