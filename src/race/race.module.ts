import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { RaceTextService } from './race-text.service';
import { RaceController } from './race.controller';
import { RaceGateway } from './race.gateway';
import { RaceService } from './race.service';
import { RatingController } from './rating.controller';
import { RatingService } from './rating.service';

@Module({
  imports: [AuthModule],
  controllers: [RaceController, RatingController],
  providers: [RaceService, RaceGateway, RaceTextService, RatingService],
  exports: [RaceService, RaceTextService, RatingService],
})
export class RaceModule {}
