import { Module } from '@nestjs/common';
import { RaceController } from './race.controller';
import { RaceService } from './race.service';
import { RaceGateway } from './race.gateway';
import { RaceResultModule } from '../race-result/race-result.module';
import { NotificationModule } from '../notification/notification.module';
import { AuthModule } from '../auth/auth.module';

@Module({
  imports: [RaceResultModule, NotificationModule, AuthModule],
  controllers: [RaceController],
  providers: [RaceService, RaceGateway],
})
export class RaceModule {}
