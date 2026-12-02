import {
  Body,
  Controller,
  DefaultValuePipe,
  Get,
  Param,
  ParseIntPipe,
  ParseUUIDPipe,
  Post,
  Query,
} from '@nestjs/common';
import { ArrayMaxSize, IsArray, IsString } from 'class-validator';
import { User } from '@prisma/client';
import { GetUser } from '../auth/decorator/get-user.decorator';
import { Public } from '../auth/decorator/public.decorator';
import { LANGUAGES } from '../shared/types/types.config';
import { DailyService } from './daily.service';

class MergeStreakDto {
  @IsArray()
  @ArrayMaxSize(400)
  @IsString({ each: true })
  dates: string[];
}

const language = (value?: string) =>
  value && (LANGUAGES as readonly string[]).includes(value) ? value : 'english';

/** The daily challenge: one text a day, first attempt counts. */
@Controller('daily')
export class DailyController {
  constructor(private readonly daily: DailyService) {}

  @Public()
  @Get('today')
  today(@Query('language') lang: string, @GetUser() user?: User) {
    return this.daily.todayView(
      language(lang),
      user?.isGuest ? undefined : user?.id,
    );
  }

  /** Your daily streak (days in a row you played). */
  @Get('streak/me')
  streak(@GetUser() user: User) {
    return this.daily.streak(user.id);
  }

  /** Adds the days played on this device to your account's streak. */
  @Post('streak/merge')
  mergeStreak(@Body() dto: MergeStreakDto, @GetUser() user: User) {
    return this.daily.mergeStreak(user.id, dto.dates);
  }

  /** A day's challenge (YYYY-MM-DD, UTC): its id, size and entrants. */
  @Public()
  @Get('day')
  async day(@Query('date') date: string, @Query('language') lang?: string) {
    const daily = await this.daily.byDate(String(date), language(lang));
    const { entrants } = await this.daily.standing(daily.id);
    return {
      id: daily.id,
      date: daily.date,
      language: daily.language,
      words: daily.text.split(' ').length,
      entrants,
    };
  }

  /**
   * Everyone's first run, best first (up to 1000). ?scope=friends for you
   * and your friends (signed in).
   */
  @Public()
  @Get(':id/board')
  board(
    @Param('id', ParseUUIDPipe) id: string,
    @Query('limit', new DefaultValuePipe(100), ParseIntPipe) limit: number,
    @Query('scope') scope?: string,
    @GetUser() user?: User,
  ) {
    return this.daily.board(id, {
      friendsOf: scope === 'friends' && user ? user.id : undefined,
      limit: Math.min(Math.max(limit, 1), 1000),
    });
  }
}
