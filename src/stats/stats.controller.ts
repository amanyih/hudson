import { Body, Controller, Get, Post, Query } from '@nestjs/common';
import { User } from '@prisma/client';
import { GetUser } from '../auth/decorator/get-user.decorator';
import { Public } from '../auth/decorator/public.decorator';
import { MergeStatsDto, StatsQueryDto } from './dto/stats-query.dto';
import { KeyStatsService } from './key-stats.service';
import { StatsService } from './stats.service';

@Controller('stats')
export class StatsController {
  constructor(
    private readonly stats: StatsService,
    private readonly keyStats: KeyStatsService,
  ) {}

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
