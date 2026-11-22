import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { LessonProgressDto } from './dto/lesson-progress.dto';

const DAY = 24 * 60 * 60 * 1000;

@Injectable()
export class LessonService {
  constructor(private prisma: PrismaService) {}

  /** Saved lesson progress for a language, or null before the first lesson. */
  async get(userId: string, language: string) {
    const row = await this.prisma.userLessonProgress.findUnique({
      where: { userId_language: { userId, language } },
    });
    return row
      ? { language, unlocked: row.unlocked, keys: row.keys }
      : { language, unlocked: null, keys: {} };
  }

  async save(userId: string, dto: LessonProgressDto) {
    const keys = dto.keys as Prisma.InputJsonValue;
    const row = await this.prisma.userLessonProgress.upsert({
      where: { userId_language: { userId, language: dto.language } },
      create: { userId, language: dto.language, unlocked: dto.unlocked, keys },
      update: { unlocked: dto.unlocked, keys },
    });
    return { language: row.language, unlocked: row.unlocked, keys: row.keys };
  }

  /**
   * Today's practice (UTC day) and the current streak: consecutive days with
   * a test, ending today or yesterday.
   */
  async today(userId: string) {
    const [today] = await this.prisma.$queryRaw<
      { tests: bigint; ms: number | null }[]
    >`
      SELECT COUNT(*) AS "tests", SUM("duration") AS "ms"
      FROM "Result"
      WHERE "userId" = ${userId} AND "createdAt" >= date_trunc('day', now() AT TIME ZONE 'UTC')
    `;
    const days = await this.prisma.$queryRaw<{ day: Date }[]>`
      SELECT DISTINCT DATE("createdAt") AS "day" FROM "Result"
      WHERE "userId" = ${userId} AND "createdAt" > now() - interval '400 days'
      ORDER BY "day" DESC
    `;
    return {
      tests: Number(today?.tests ?? 0),
      ms: Math.round(today?.ms ?? 0),
      streak: currentStreak(
        days.map(d => d.day),
        new Date(),
      ),
    };
  }
}

/** Days (newest first) → length of the run that ends today or yesterday. */
export function currentStreak(days: Date[], now: Date) {
  const utc = (d: Date) =>
    Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
  let expected = utc(now);
  if (!days.length) return 0;
  if (utc(days[0]) !== expected) expected -= DAY;
  let streak = 0;
  for (const day of days) {
    if (utc(day) !== expected) break;
    streak++;
    expected -= DAY;
  }
  return streak;
}
