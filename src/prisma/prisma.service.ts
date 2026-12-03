import {
  Injectable,
  OnApplicationShutdown,
  OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaClient } from '@prisma/client';
import { Config, DatabaseConfig } from '../shared/types/config.type';
import { traceQueries } from '../telemetry/prisma-tracing';
import { TRANSACTION_MAX_WAIT_MS } from './busy-retry';

@Injectable()
export class PrismaService
  extends PrismaClient
  implements OnModuleInit, OnApplicationShutdown
{
  constructor(private configService: ConfigService) {
    super({
      datasources: {
        db: {
          url: configService.get<DatabaseConfig>(Config.DATABASE).datasources.db
            .url,
        },
      },
      transactionOptions: { maxWait: TRANSACTION_MAX_WAIT_MS },
    });
    this.$use(traceQueries);
  }

  async onModuleInit() {
    await this.$connect();
  }

  /** After the server has stopped taking requests, so none lose the DB. */
  async onApplicationShutdown() {
    await this.$disconnect();
  }
}
