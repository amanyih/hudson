import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { RaceTextService } from './race-text.service';
import { RaceController } from './race.controller';
import { RaceGateway } from './race.gateway';
import { RaceService } from './race.service';

@Module({
  imports: [AuthModule],
  controllers: [RaceController],
  providers: [RaceService, RaceGateway, RaceTextService],
  exports: [RaceService, RaceTextService],
})
export class RaceModule {}
