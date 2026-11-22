import { Controller, Get } from '@nestjs/common';
import { Public } from '../auth/decorator/public.decorator';
import { StatsService } from './stats.service';

@Public()
@Controller('stats')
export class StatsController {
  constructor(private readonly stats: StatsService) {}

  /** Site-wide numbers for the landing page. */
  @Get('public')
  publicStats() {
    return this.stats.publicStats();
  }
}
