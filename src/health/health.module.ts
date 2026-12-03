import { Module } from '@nestjs/common';
import { HealthController } from './health.controller';
import { JwksProbe } from './jwks-probe';

@Module({
  controllers: [HealthController],
  providers: [JwksProbe],
})
export class HealthModule {}
