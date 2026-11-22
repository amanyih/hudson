import { Injectable } from '@nestjs/common';
import { UserData } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { RaceService } from '../race/race.service';
import { UpdateUserDataDto } from './dto/update-user-data.dto';

@Injectable()
export class UserDataService {
  constructor(
    private prisma: PrismaService,
    private races: RaceService,
  ) {}

  findMine(userId: string): Promise<UserData> {
    return this.prisma.userData.upsert({
      where: { userId },
      create: { userId },
      update: {},
    });
  }

  /** Applies only the fields present in the request. */
  async updateMine(userId: string, dto: UpdateUserDataDto): Promise<UserData> {
    const data = Object.fromEntries(
      Object.entries(dto).filter(([, value]) => value !== undefined),
    );
    const saved = await this.prisma.userData.upsert({
      where: { userId },
      create: { userId, ...data },
      update: data,
    });
    // Lobbies show names and cars: let other racers see the change.
    if ('avatar' in data || 'displayName' in data) {
      void this.races.racerUpdated(userId);
    }
    return saved;
  }
}
