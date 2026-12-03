import { Module } from '@nestjs/common';
import { ResultService } from './result.service';
import { ResultController } from './result.controller';
import { DailyModule } from '../daily/daily.module';
import { publicCacheMsProvider } from '../shared/cache/ttl-cache';

@Module({
  imports: [DailyModule],
  controllers: [ResultController],
  providers: [ResultService, publicCacheMsProvider],
})
export class ResultModule {}
