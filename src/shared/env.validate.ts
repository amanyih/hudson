import { Transform, plainToInstance } from 'class-transformer';
import {
  IsEnum,
  IsIn,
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
}

export function validate(config: Record<string, unknown>) {
  const validatedConfig = plainToInstance(EnvironmentVariables, config, {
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
