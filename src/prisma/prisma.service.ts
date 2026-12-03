import {
  Injectable,
  OnApplicationShutdown,
  OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaClient } from '@prisma/client';
import { Config, DatabaseConfig } from '../shared/types/config.type';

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
    });
  }

  async onModuleInit() {
    await this.$connect();
  }

  /** After the server has stopped taking requests, so none lose the DB. */
  async onApplicationShutdown() {
    await this.$disconnect();
  }
}
