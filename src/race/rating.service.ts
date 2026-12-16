import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { isProvisional, PLACEMENT_RACES } from './rating';

export type RatingEntry = {
  rank: number;
  userId: string;
  username: string;
  displayName: string;
  avatar: string;
  rating: number;
  peak: number;
  races: number;
  wins: number;
};

export type MyRating = {
  rating: number;
  peak: number;
  races: number;
  provisional: boolean;
  /** On the board once placed (PLACEMENT_RACES rated races, verified). */
  placed: boolean;
  racesToPlace: number;
  /** Board rank (everyone), null until placed. */
  rank: number | null;
};

/** Who's on the rating board: verified accounts with their placement done. */
const onBoard = Prisma.sql`u."verified" AND NOT u."isGuest" AND u."ratedRaces" >= ${PLACEMENT_RACES}`;

const friendsOf = (
  userId: string,
) => Prisma.sql`AND (u."id" = ${userId} OR u."id" IN (
  SELECT CASE WHEN f."requesterId" = ${userId} THEN f."addresseeId" ELSE f."requesterId" END
  FROM "Friendship" f
  WHERE f."status" = 'ACCEPTED'
    AND (f."requesterId" = ${userId} OR f."addresseeId" = ${userId})
))`;

/** The race rating board and each racer's own standing. */
@Injectable()
export class RatingService {
  constructor(private readonly prisma: PrismaService) {}

  async board({
    limit = 50,
    friendsOfUser,
  }: { limit?: number; friendsOfUser?: string } = {}): Promise<RatingEntry[]> {
    const rows = await this.prisma.$queryRaw<Omit<RatingEntry, 'rank'>[]>`
      SELECT u."id" AS "userId", u."username",
        COALESCE(NULLIF(ud."displayName", ''), u."username") AS "displayName",
        COALESCE(ud."avatar", '') AS "avatar",
        u."raceRating" AS "rating", u."peakRating" AS "peak",
        u."ratedRaces" AS "races",
        (SELECT COUNT(*)::int FROM "RaceResult" rr
          WHERE rr."userId" = u."id" AND rr."isWinner") AS "wins"
      FROM "User" u
      LEFT JOIN "UserData" ud ON ud."userId" = u."id"
      WHERE ${onBoard}
        ${friendsOfUser ? friendsOf(friendsOfUser) : Prisma.empty}
      ORDER BY u."raceRating" DESC, u."ratedRaces" DESC, u."createdAt" ASC
      LIMIT ${limit}
    `;
    return rows.map((row, index) => ({ rank: index + 1, ...row }));
  }

  /** How many are on the board (everyone). */
  async racers(): Promise<number> {
    const [row] = await this.prisma.$queryRaw<{ n: number }[]>`
      SELECT COUNT(*)::int AS "n" FROM "User" u WHERE ${onBoard}
    `;
    return row?.n ?? 0;
  }

  async mine(userId: string): Promise<MyRating | null> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: {
        raceRating: true,
        peakRating: true,
        ratedRaces: true,
        verified: true,
        isGuest: true,
      },
    });
    if (!user || user.isGuest) return null;
    const placed = user.verified && user.ratedRaces >= PLACEMENT_RACES;
    let rank: number | null = null;
    if (placed) {
      const [row] = await this.prisma.$queryRaw<{ n: number }[]>`
        SELECT COUNT(*)::int AS "n" FROM "User" u
        WHERE ${onBoard} AND u."raceRating" > ${user.raceRating}
      `;
      rank = (row?.n ?? 0) + 1;
    }
    return {
      rating: user.raceRating,
      peak: user.peakRating,
      races: user.ratedRaces,
      provisional: isProvisional(user.ratedRaces),
      placed,
      racesToPlace: Math.max(0, PLACEMENT_RACES - user.ratedRaces),
      rank,
    };
  }
}
