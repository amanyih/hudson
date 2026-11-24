import { LANGUAGES } from '../shared/types/types.config';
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
 * Profile dashboard data and full history for the signed-in user, plus a
 * reduced public view of anyone's profile.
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

  /** Per-key change since your first tests (?language= to pick one). */
  @Get('me/improvement')
  improvement(@Query('language') language: string, @GetUser() user: User) {
    return this.dashboard.improvement(
      user.id,
      LANGUAGES.includes(language) ? language : undefined,
    );
  }

  @Get('me/races')
  myRaces(@Query() q: RaceHistoryQueryDto, @GetUser() user: User) {
    return this.dashboard.races(user.id, q);
  }

  /** A public profile's numbers: only the shareable parts (see publicView). */
  @Public()
  @Get('user/:handle')
  async of(@Param('handle') handle: string, @Query('tz') tz?: string) {
    const offset = Math.max(-840, Math.min(840, Number(tz) || 0));
    return this.dashboard.publicView(
      await this.dashboard.resolve(handle),
      offset,
    );
  }
}
