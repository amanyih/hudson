import { INestApplication, ValidationPipe } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { NestExpressApplication } from '@nestjs/platform-express';
import helmet from 'helmet';
import { GlobalExceptionFilter } from './filters/global-exception.filter';
import { Config, EnvConfig } from './shared/types/config.type';

/** Shared HTTP setup for the real server and e2e tests. */
export function configureApp(app: INestApplication) {
  const envConfig = app.get(ConfigService).get<EnvConfig>(Config.ENV);

  // Behind a reverse proxy, use the client IP from X-Forwarded-For for rate
  // limiting (e.g. TRUST_PROXY=1 for one proxy hop).
  if (process.env.TRUST_PROXY) {
    (app as NestExpressApplication).set(
      'trust proxy',
      Number(process.env.TRUST_PROXY) || process.env.TRUST_PROXY,
    );
  }
  app.use(helmet());
  // An hour-long test carries ~20k key timings (several hundred KB of JSON);
  // the default 100 KB limit would reject it.
  (app as NestExpressApplication).useBodyParser('json', { limit: '1mb' });

  app.enableCors({ origin: envConfig.corsOrigins, credentials: true });
  app.setGlobalPrefix('api');
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
      transformOptions: { enableImplicitConversion: true },
    }),
  );
  app.useGlobalFilters(new GlobalExceptionFilter());
  app.enableShutdownHooks();
  return envConfig;
}
