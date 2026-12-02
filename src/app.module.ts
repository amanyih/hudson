import { MiddlewareConsumer, Module, NestModule } from '@nestjs/common';
import { AuthModule } from './auth/auth.module';
import { PrismaModule } from './prisma/prisma.module';
import { UserModule } from './user/user.module';
import { ConfigModule } from '@nestjs/config';
import {
  AuthConfig,
  DatabaseConfig,
  EnvConfig,
  RaceConfig,
} from './shared/configuration';
import { validate } from './shared/env.validate';
import { ResultModule } from './result/result.module';
import { UserDataModule } from './user-data/user-data.module';
import { BadgeModule } from './badge/badge.module';
import { ConfigurationModule } from './configuration/configuration.module';
import { RaceModule } from './race/race.module';
import { RequestLoggerMiddleware } from './middleware/request.logger.middleware';
import { APP_GUARD, APP_INTERCEPTOR } from '@nestjs/core';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { ResponseInterceptor } from './interceptors/response.interceptor';
import { JwtGuard } from './auth/guard/jwt.guard';
import { NotificationModule } from './notification/notification.module';
import { ProgressModule } from './progress/progress.module';
import { DailyModule } from './daily/daily.module';
import { StatsModule } from './stats/stats.module';
import { DashboardModule } from './dashboard/dashboard.module';
import { HealthController } from './health/health.controller';
import { FriendModule } from './friend/friend.module';
import { FeedbackModule } from './feedback/feedback.module';
import { NotificationActionsModule } from './notification-actions/notification-actions.module';
import { GrowthModule } from './growth/growth.module';

@Module({
  imports: [
    // Per-IP request budget; tune with RATE_LIMIT_PER_MINUTE.
    ThrottlerModule.forRoot([
      {
        ttl: 60_000,
        limit: Number(process.env.RATE_LIMIT_PER_MINUTE) || 300,
      },
    ]),
    AuthModule,
    PrismaModule,
    UserModule,
    ConfigModule.forRoot({
      isGlobal: true,
      load: [DatabaseConfig, AuthConfig, EnvConfig, RaceConfig],
      validate,
    }),
    ResultModule,
    UserDataModule,
    BadgeModule,
    ProgressModule,
    StatsModule,
    DashboardModule,
    ConfigurationModule,
    RaceModule,
    DailyModule,
    NotificationModule,
    FriendModule,
    FeedbackModule,
    NotificationActionsModule,
    GrowthModule,
  ],
  controllers: [HealthController],
  providers: [
    {
      provide: APP_INTERCEPTOR,
      useClass: ResponseInterceptor,
    },
    {
      provide: APP_GUARD,
      useClass: ThrottlerGuard,
    },
    {
      provide: APP_GUARD,
      useClass: JwtGuard,
    },
  ],
})
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer) {
    consumer.apply(RequestLoggerMiddleware).forRoutes('{*splat}');
  }
}
