import { INestApplication, ValidationPipe } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { GlobalExceptionFilter } from './filters/global-exception.filter';
import { Config, EnvConfig } from './shared/types/config.type';

/** Shared HTTP setup for the real server and e2e tests. */
export function configureApp(app: INestApplication) {
  const envConfig = app.get(ConfigService).get<EnvConfig>(Config.ENV);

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
