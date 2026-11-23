import { Body, Controller, Get, Post, Put, Query } from '@nestjs/common';
import { User } from '@prisma/client';
import { GetUser } from '../auth/decorator/get-user.decorator';
import { Public } from '../auth/decorator/public.decorator';
import { LessonProgressDto } from './dto/lesson-progress.dto';
import { MergeStatsDto, StatsQueryDto } from './dto/stats-query.dto';
import { KeyStatsService } from './key-stats.service';
import { LessonService } from './lesson.service';
import { StatsService } from './stats.service';

@Controller('stats')
export class StatsController {
  constructor(
    private readonly stats: StatsService,
    private readonly keyStats: KeyStatsService,
    private readonly lessons: LessonService,
  ) {}

  /** Today's tests and minutes, plus the current daily streak. */
  @Get('me/today')
  today(@GetUser() user: User) {
    return this.lessons.today(user.id);
  }

  /** Lesson progress in a language (unlocked is null before the first). */
  @Get('me/lessons')
  lessonProgress(@Query() q: StatsQueryDto, @GetUser() user: User) {
    return this.lessons.get(user.id, q.language);
  }

  @Put('me/lessons')
  saveLessonProgress(@Body() dto: LessonProgressDto, @GetUser() user: User) {
    return this.lessons.save(user.id, dto);
  }

  /** Site-wide numbers for the landing page. */
  @Public()
  @Get('public')
  publicStats() {
    return this.stats.publicStats();
  }

  /** Your per-key totals in a language. */
  @Get('me/keys')
  keys(@Query() q: StatsQueryDto, @GetUser() user: User) {
    return this.keyStats.keys(user.id, q.language);
  }

  /** Your letter-pair totals, most practised first. */
  @Get('me/bigrams')
  bigrams(@Query() q: StatsQueryDto, @GetUser() user: User) {
    return this.keyStats.bigrams(user.id, q.language, q.limit);
  }

  /** Weakest keys and letter pairs (drives Smart practice). */
  @Get('me/weakness')
  weakness(@Query() q: StatsQueryDto, @GetUser() user: User) {
    return this.keyStats.weakness(user.id, q.language);
  }

  /** Adds stats collected while signed out. */
  @Post('me/merge')
  async merge(@Body() dto: MergeStatsDto, @GetUser() user: User) {
    await this.keyStats.apply(
      this.keyStats.db,
      user.id,
      dto.language,
      dto.keyStats,
      dto.bigramStats,
    );
    return this.keyStats.weakness(user.id, dto.language);
  }
}
