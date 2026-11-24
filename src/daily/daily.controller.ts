import {
  Controller,
  DefaultValuePipe,
  Get,
  Param,
  ParseUUIDPipe,
  Query,
} from '@nestjs/common';
import { User } from '@prisma/client';
import { GetUser } from '../auth/decorator/get-user.decorator';
import { Public } from '../auth/decorator/public.decorator';
import { LANGUAGES } from '../shared/types/types.config';
import { DailyService } from './daily.service';

/** The daily challenge: one text a day, first attempt counts. */
@Controller('daily')
export class DailyController {
  constructor(private readonly daily: DailyService) {}

  @Public()
  @Get('today')
  today(
    @Query('language', new DefaultValuePipe('english')) language: string,
    @GetUser() user?: User,
  ) {
    const lang = (LANGUAGES as readonly string[]).includes(language)
      ? language
      : 'english';
    return this.daily.todayView(lang, user?.isGuest ? undefined : user?.id);
  }

  /** ?scope=friends for you and your friends (signed in). */
  @Public()
  @Get(':id/board')
  board(
    @Param('id', ParseUUIDPipe) id: string,
    @Query('scope') scope?: string,
    @GetUser() user?: User,
  ) {
    return this.daily.board(id, {
      friendsOf: scope === 'friends' && user ? user.id : undefined,
    });
  }
}
