import {
  Body,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { User } from '@prisma/client';
import { GetUser } from '../auth/decorator/get-user.decorator';
import { Public } from '../auth/decorator/public.decorator';
import {
  UserRateLimit,
  UserRateLimitGuard,
} from '../auth/guard/user-rate-limit.guard';
import { PaginationDto } from '../shared/types/pagination.dto';
import { CreateResultDto } from './dto/create-result.dto';
import { LeaderboardQueryDto } from './dto/leaderboard-query.dto';
import { ResultService } from './result.service';

@Controller('result')
export class ResultController {
  constructor(private readonly resultService: ResultService) {}

  /** The shortest test is 5 s; nobody honestly finishes 20 a minute. */
  @Post()
  @UseGuards(UserRateLimitGuard)
  @UserRateLimit({
    name: 'results',
    env: 'RESULT_RATE_LIMIT_PER_MINUTE',
    perMinute: 20,
  })
  create(@Body() createResultDto: CreateResultDto, @GetUser() user: User) {
    // Guests save a result only to share it; it moves to their account if
    // they sign up.
    if (user.isGuest && !createResultDto.shared) {
      throw new ForbiddenException('Create an account to save results');
    }
    return this.resultService.create(createResultDto, user.id, {
      guest: user.isGuest,
    });
  }

  /** Make one of your results viewable by anyone with its link. */
  @Post(':id/share')
  share(@Param('id', ParseUUIDPipe) id: string, @GetUser() user: User) {
    return this.resultService.share(id, user.id);
  }

  /** A shared result, with who typed it (for /result/:id and its card). */
  @Public()
  @Get(':id/public')
  findShared(@Param('id', ParseUUIDPipe) id: string) {
    return this.resultService.findShared(id);
  }

  @Get('me')
  findMine(@Query() paginationDto: PaginationDto, @GetUser() user: User) {
    return this.resultService.findForUser(user.id, paginationDto);
  }

  /** Best WPM per test configuration (mode, length, language). */
  @Get('me/bests')
  myBests(@GetUser() user: User) {
    return this.resultService.personalBests(user.id);
  }

  @Public()
  @Get('leaderboard')
  leaderboard(@Query() query: LeaderboardQueryDto) {
    return this.resultService.getLeaderboard(query);
  }

  /** Typists on the board, the median best and (signed in) your rank. */
  @Public()
  @Get('leaderboard/summary')
  leaderboardSummary(
    @Query() query: LeaderboardQueryDto,
    @GetUser() user?: User,
  ) {
    return this.resultService.leaderboardSummary(query, user?.id);
  }

  @Get(':id')
  findOne(@Param('id', ParseUUIDPipe) id: string, @GetUser() user: User) {
    return this.resultService.findOwned(id, user.id);
  }

  @Delete(':id')
  remove(@Param('id', ParseUUIDPipe) id: string, @GetUser() user: User) {
    return this.resultService.remove(id, user.id);
  }
}
