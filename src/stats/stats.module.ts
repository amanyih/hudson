import { Module } from '@nestjs/common';
import { RaceModule } from '../race/race.module';
import { StatsController } from './stats.controller';
import { StatsService } from './stats.service';

@Module({
  imports: [RaceModule],
  controllers: [StatsController],
  providers: [StatsService],
})
export class StatsModule {}
