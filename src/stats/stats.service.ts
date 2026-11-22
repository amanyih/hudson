import { Injectable } from '@nestjs/common';
import { RaceStatus } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';

export type PublicStats = {
  racers: number;
  testsCompleted: number;
  racesFinished: number;
  topWpm: number;
  podium: {
    userId: string;
    displayName: string;
    avatar: string;
    wpm: number;
  }[];
};

const CACHE_MS = 30_000;

@Injectable()
export class StatsService {
  private cache?: { at: number; value: PublicStats };

  constructor(private prisma: PrismaService) {}

  async publicStats(): Promise<PublicStats> {
    if (this.cache && Date.now() - this.cache.at < CACHE_MS) {
      return this.cache.value;
    }

    const [racers, testsCompleted, racesFinished, podium] = await Promise.all([
      this.prisma.user.count(),
      this.prisma.result.count(),
      this.prisma.race.count({ where: { status: RaceStatus.FINISHED } }),
      this.prisma.$queryRaw<PublicStats['podium']>`
        SELECT best.* FROM (
          SELECT DISTINCT ON (r."userId") r."userId", r."wpm",
            COALESCE(NULLIF(ud."displayName", ''), 'Anonymous') AS "displayName",
            COALESCE(ud."avatar", '') AS "avatar"
          FROM "Result" r
          LEFT JOIN "UserData" ud ON ud."userId" = r."userId"
          ORDER BY r."userId", r."wpm" DESC
        ) best
        ORDER BY best."wpm" DESC
        LIMIT 3
      `,
    ]);

    const value = {
      racers,
      testsCompleted,
      racesFinished,
      topWpm: podium[0]?.wpm ?? 0,
      podium,
    };
    this.cache = { at: Date.now(), value };
    return value;
  }
}
