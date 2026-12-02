import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
} from '@nestjs/common';
import {
  ArrayMaxSize,
  IsArray,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Min,
} from 'class-validator';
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

/** ?limit (100 by default, at most 1000) and ?scope=friends. */
class BoardQueryDto {
  @IsOptional()
  @IsInt()
  @Min(1)
  limit: number = 100;

  @IsOptional()
  @IsIn(['all', 'friends'])
  scope?: 'all' | 'friends';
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
    @Query() query: BoardQueryDto,
    @GetUser() user?: User,
  ) {
    return this.daily.board(id, {
      friendsOf: query.scope === 'friends' && user ? user.id : undefined,
      limit: Math.min(query.limit, 1000),
    });
  }
}
