import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { DailyChallenge, Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { RaceTextService } from '../race/race-text.service';
import { publicTypist } from '../result/ranked';
import { Language } from '../shared/types/types.config';
import { dailyStreak } from './streak';

/** Words in a daily challenge (about 30–60 s for most typists). */
export const DAILY_WORDS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;
/** A run started just before midnight (UTC) still counts for its day. */
const LATE_MS = 10 * 60 * 1000;

export const utcDate = (at = new Date()) => at.toISOString().slice(0, 10);

export type DailyEntry = {
  rank: number;
  userId: string;
  username: string;
  displayName: string;
  avatar: string;
  /** Total XP, shown small beside the name. */
  xp: number;
  wpm: number;
  accuracy: number;
  createdAt: Date;
};

@Injectable()
export class DailyService {
  constructor(
    private prisma: PrismaService,
    private text: RaceTextService,
  ) {}

  /** Today's challenge in a language, created by whoever asks first. */
  async today(language: string): Promise<DailyChallenge> {
    const date = utcDate();
    const existing = await this.prisma.dailyChallenge.findUnique({
      where: { date_language: { date, language } },
    });
    if (existing) return existing;
    try {
      return await this.prisma.dailyChallenge.create({
        data: {
          date,
          language,
          text: this.text.generate({
            words: DAILY_WORDS,
            language: language as Language,
            punctuation: false,
            numbers: false,
          }),
        },
      });
    } catch (error) {
      // Someone else created it at the same moment.
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        return this.prisma.dailyChallenge.findUniqueOrThrow({
          where: { date_language: { date, language } },
        });
      }
      throw error;
    }
  }

  /** A past (or today's) challenge by date; past days aren't created. */
  async byDate(date: string, language: string) {
    if (date === utcDate()) return this.today(language);
    const daily = await this.prisma.dailyChallenge.findUnique({
      where: { date_language: { date, language } },
    });
    if (!daily) throw new NotFoundException('No daily challenge that day');
    return daily;
  }

  /** The days a user played, as a streak. */
  async streak(userId: string) {
    const plays = await this.prisma.dailyPlay.findMany({
      where: { userId },
      select: { date: true },
    });
    return dailyStreak(
      plays.map(p => p.date),
      utcDate(),
    );
  }

  recordPlay(userId: string, dailyId: string) {
    return this.prisma.$executeRaw`
      INSERT INTO "DailyPlay" ("userId", "date")
      SELECT ${userId}, d."date" FROM "DailyChallenge" d WHERE d."id" = ${dailyId}
      ON CONFLICT DO NOTHING
    `;
  }

  /**
   * A device's local streak joins the account at sign-in. Only real past
   * days are taken (no future dates, at most a year back).
   */
  async mergeStreak(userId: string, dates: string[]) {
    const today = utcDate();
    const yearAgo = utcDate(new Date(Date.now() - 366 * DAY_MS));
    const valid = [...new Set(dates)].filter(
      d =>
        /^\d{4}-\d{2}-\d{2}$/.test(d) &&
        !Number.isNaN(Date.parse(d)) &&
        d <= today &&
        d >= yearAgo,
    );
    if (valid.length) {
      await this.prisma.dailyPlay.createMany({
        data: valid.map(date => ({ userId, date })),
        skipDuplicates: true,
      });
    }
    return this.streak(userId);
  }

  /** Where a user's first run put them on a challenge's board. */
  async standing(dailyId: string, userId?: string) {
    const board = await this.board(dailyId, { limit: 5000 });
    const mine = userId ? board.find(e => e.userId === userId) : undefined;
    return { rank: mine?.rank ?? null, entrants: board.length };
  }

  /** Today's challenge with its board size and (signed in) your standing. */
  async todayView(language: string, userId?: string) {
    const daily = await this.today(language);
    const board = await this.board(daily.id, { limit: 1000 });
    const mine = userId ? board.find(e => e.userId === userId) : undefined;
    const attempts = userId
      ? await this.prisma.result.count({
          where: { dailyId: daily.id, userId },
        })
      : 0;
    const next = new Date(`${daily.date}T00:00:00.000Z`).getTime() + DAY_MS;
    return {
      id: daily.id,
      date: daily.date,
      language: daily.language,
      text: daily.text,
      words: daily.text.split(' ').length,
      endsAt: new Date(next).toISOString(),
      entrants: board.length,
      top: board.slice(0, 5),
      me: userId
        ? {
            streak: await this.streak(userId),
            attempts,
            rank: mine?.rank ?? null,
            wpm: mine?.wpm ?? null,
            accuracy: mine?.accuracy ?? null,
          }
        : null,
    };
  }

  /**
   * Each typist's first attempt, best first. Flagged first attempts drop the
   * typist from the board (a retry can't replace them).
   */
  async board(
    dailyId: string,
    { friendsOf, limit = 50 }: { friendsOf?: string; limit?: number } = {},
  ): Promise<DailyEntry[]> {
    const exists = await this.prisma.dailyChallenge.count({
      where: { id: dailyId },
    });
    if (!exists) throw new NotFoundException('Daily challenge not found');
    const friends = friendsOf
      ? Prisma.sql`AND (first."userId" = ${friendsOf} OR first."userId" IN (
          SELECT CASE WHEN f."requesterId" = ${friendsOf} THEN f."addresseeId" ELSE f."requesterId" END
          FROM "Friendship" f
          WHERE f."status" = 'ACCEPTED'
            AND (f."requesterId" = ${friendsOf} OR f."addresseeId" = ${friendsOf})
        ))`
      : Prisma.empty;
    const rows = await this.prisma.$queryRaw<Omit<DailyEntry, 'rank'>[]>`
      SELECT first."userId", u."username",
        COALESCE(NULLIF(ud."displayName", ''), u."username") AS "displayName",
        COALESCE(ud."avatar", '') AS "avatar",
        COALESCE(ud."xp", 0) AS "xp",
        first."wpm", first."accuracy", first."createdAt"
      FROM (
        SELECT DISTINCT ON (r."userId") r."userId", r."wpm", r."accuracy",
          r."createdAt", r."flagged"
        FROM "Result" r
        WHERE r."dailyId" = ${dailyId}
        ORDER BY r."userId", r."createdAt" ASC
      ) first
      JOIN "User" u ON u."id" = first."userId"
      LEFT JOIN "UserData" ud ON ud."userId" = first."userId"
      WHERE NOT first."flagged"
        AND ${publicTypist(Prisma.raw('first."userId"'))}
        ${friends}
      ORDER BY first."wpm" DESC, first."accuracy" DESC, first."createdAt" ASC
      LIMIT ${limit}
    `;
    return rows.map((row, index) => ({ rank: index + 1, ...row }));
  }

  /**
   * Checks a daily result belongs to a challenge that's still open and has
   * that challenge's length. Throws if not.
   */
  async checkResult(
    dailyId: string | undefined,
    mode: string,
    submode: number,
  ): Promise<DailyChallenge> {
    if (!dailyId) throw new BadRequestException('A daily result needs dailyId');
    const daily = await this.prisma.dailyChallenge.findUnique({
      where: { id: dailyId },
    });
    if (!daily) throw new BadRequestException('Unknown daily challenge');
    const end =
      new Date(`${daily.date}T00:00:00.000Z`).getTime() + DAY_MS + LATE_MS;
    if (Date.now() > end) {
      throw new BadRequestException('That daily challenge has ended');
    }
    if (mode !== 'WORDS' || submode !== daily.text.split(' ').length) {
      throw new BadRequestException("Result doesn't match the daily text");
    }
    return daily;
  }
}
