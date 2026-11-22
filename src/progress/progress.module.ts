import { Global, Module } from '@nestjs/common';
import { KeyStatsService } from '../stats/key-stats.service';
import { ProgressService } from './progress.service';

@Global()
@Module({
  providers: [ProgressService, KeyStatsService],
  exports: [ProgressService, KeyStatsService],
})
export class ProgressModule {}
