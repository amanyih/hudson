import { Module } from '@nestjs/common';
import { ResultService } from './result.service';
import { ResultController } from './result.controller';
import { DailyModule } from '../daily/daily.module';

@Module({
  imports: [DailyModule],
  controllers: [ResultController],
  providers: [ResultService],
})
export class ResultModule {}
