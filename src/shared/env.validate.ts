import { Transform, plainToInstance } from 'class-transformer';
import {
  IsEnum,
  IsIn,
  IsUrl,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  Max,
  Min,
  validateSync,
} from 'class-validator';
import { LOG_LEVELS } from '../logging/logging.module';
import { Environment } from './types/config.type';

class EnvironmentVariables {
  @IsEnum(Environment)
  NODE_ENV: Environment;

  @Transform(({ value }) => parseInt(value, 10), { toClassOnly: true })
  @IsNumber()
  @Min(3000)
  @Max(65535)
  PORT = 3000;

  @IsNotEmpty()
  DATABASE_URL: string;

  @IsOptional()
  BETTER_AUTH_JWT_ISSUER?: string;

  @IsOptional()
  BETTER_AUTH_JWT_AUDIENCE?: string;

  @IsNotEmpty()
  BETTER_AUTH_JWKS_URL: string;

  @IsOptional()
  CORS_ORIGINS?: string;

  /** Default: info (silent in tests). */
  @IsOptional()
  @IsIn(LOG_LEVELS)
  LOG_LEVEL?: string;

  /** Error reports go to Sentry when set. */
  @IsOptional()
  @IsUrl({ require_tld: false, protocols: ['https', 'http'] })
  SENTRY_DSN?: string;

  @IsOptional()
  SENTRY_ENVIRONMENT?: string;

  /** Telemetry (OTLP) collector; telemetry is off when unset. */
  @IsOptional()
  @IsUrl({ require_tld: false, protocols: ['https', 'http'] })
  OTEL_EXPORTER_OTLP_ENDPOINT?: string;

  /** How long public boards and landing numbers are reused (ms; 0 = off). */
  @IsOptional()
  @Transform(({ value }) => Number(value), { toClassOnly: true })
  @IsNumber()
  @Min(0)
  @Max(600_000)
  PUBLIC_CACHE_MS?: number;

  /** The commit the image was built from; tags telemetry and errors. */
  @IsOptional()
  GIT_SHA?: string;

  /** The site's public URL, for links in emails and notifications. */
  @IsOptional()
  @IsUrl({ require_tld: false, protocols: ['https', 'http'] })
  SITE_URL?: string;

  /** Email goes out through this SMTP server; without it, mail is logged. */
  @IsOptional()
  SMTP_HOST?: string;

  @IsOptional()
  @Transform(({ value }) => Number(value), { toClassOnly: true })
  @IsNumber()
  @Min(1)
  @Max(65535)
  SMTP_PORT?: number;

  @IsOptional()
  @IsIn(['true', 'false'])
  SMTP_SECURE?: string;

  @IsOptional()
  SMTP_USER?: string;

  @IsOptional()
  SMTP_PASSWORD?: string;

  @IsOptional()
  SMTP_FROM?: string;

  /** Hour (UTC) the daily streak reminders go out; default 18. */
  @IsOptional()
  @Transform(({ value }) => Number(value), { toClassOnly: true })
  @IsNumber()
  @Min(0)
  @Max(23)
  STREAK_REMINDER_HOUR?: number;

  /** Hour (UTC) the daily Grand Prix starts; default 19. */
  @IsOptional()
  @Transform(({ value }) => Number(value), { toClassOnly: true })
  @IsNumber()
  @Min(0)
  @Max(23)
  GRAND_PRIX_HOUR?: number;
}

export function validate(config: Record<string, unknown>) {
  // An empty variable means "not set" (compose files pass optional settings
  // through as empty strings), so it is checked as missing.
  const given = Object.fromEntries(
    Object.entries(config).filter(([, value]) => value !== ''),
  );
  const validatedConfig = plainToInstance(EnvironmentVariables, given, {
    enableImplicitConversion: true,
  });
  const errors = validateSync(validatedConfig, {
    skipMissingProperties: false,
  });

  if (errors.length > 0) {
    throw new Error(errors.toString());
  }
  return validatedConfig;
}
