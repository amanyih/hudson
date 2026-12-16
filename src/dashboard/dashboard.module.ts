import { Module } from '@nestjs/common';
import { RaceModule } from '../race/race.module';
import { DashboardController } from './dashboard.controller';
import { DashboardService } from './dashboard.service';

@Module({
  imports: [RaceModule],
  controllers: [DashboardController],
  providers: [DashboardService],
})
export class DashboardModule {}
