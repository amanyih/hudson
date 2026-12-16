import { Module } from '@nestjs/common';
import { NotificationModule } from '../notification/notification.module';
import { RaceModule } from '../race/race.module';
import { GrandPrixController } from './grand-prix.controller';
import { GrandPrixService } from './grand-prix.service';

@Module({
  imports: [RaceModule, NotificationModule],
  controllers: [GrandPrixController],
  providers: [GrandPrixService],
})
export class GrandPrixModule {}
