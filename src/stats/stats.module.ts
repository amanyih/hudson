import { Module } from '@nestjs/common';
import { RaceModule } from '../race/race.module';
import { StatsController } from './stats.controller';
import { LessonService } from './lesson.service';
import { StatsService } from './stats.service';
import { publicCacheMsProvider } from '../shared/cache/ttl-cache';

@Module({
  imports: [RaceModule],
  controllers: [StatsController],
  providers: [StatsService, LessonService, publicCacheMsProvider],
})
export class StatsModule {}
