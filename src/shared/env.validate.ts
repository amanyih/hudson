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
