import { Controller, Get, Param, Query } from '@nestjs/common';
import { User } from '@prisma/client';
import { GetUser } from '../auth/decorator/get-user.decorator';
import { Public } from '../auth/decorator/public.decorator';
import { DashboardService } from './dashboard.service';
import {
  DashboardQueryDto,
  HistoryQueryDto,
  RaceHistoryQueryDto,
} from './dto/dashboard-query.dto';

/**
 * Profile dashboard data and full history. Typing stats are public (like the
 * rest of a profile); single results stay private to their owner.
 */
@Controller('dashboard')
export class DashboardController {
  constructor(private readonly dashboard: DashboardService) {}

  @Get('me')
  mine(@Query() q: DashboardQueryDto, @GetUser() user: User) {
    return this.dashboard.dashboard(user.id, q);
  }

  @Get('me/history')
  myHistory(@Query() q: HistoryQueryDto, @GetUser() user: User) {
    return this.dashboard.history(user.id, q);
  }

  @Get('me/races')
  myRaces(@Query() q: RaceHistoryQueryDto, @GetUser() user: User) {
    return this.dashboard.races(user.id, q);
  }

  @Public()
  @Get('user/:handle')
  async of(@Param('handle') handle: string, @Query() q: DashboardQueryDto) {
    return this.dashboard.dashboard(await this.dashboard.resolve(handle), q);
  }

  @Public()
  @Get('user/:handle/history')
  async historyOf(
    @Param('handle') handle: string,
    @Query() q: HistoryQueryDto,
  ) {
    return this.dashboard.history(await this.dashboard.resolve(handle), q);
  }

  @Public()
  @Get('user/:handle/races')
  async racesOf(
    @Param('handle') handle: string,
    @Query() q: RaceHistoryQueryDto,
  ) {
    return this.dashboard.races(await this.dashboard.resolve(handle), q);
  }
}
