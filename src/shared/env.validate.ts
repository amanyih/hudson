import { Transform, plainToInstance } from 'class-transformer';
import {
  IsEnum,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  Max,
  Min,
  validateSync,
} from 'class-validator';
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
  JWT_SECRET?: string;

  @IsOptional()
  JWT_EXPIRES_IN?: string;

  @IsOptional()
  GOOGLE_CLIENT_ID?: string;

  @IsOptional()
  GOOGLE_CLIENT_SECRET?: string;

  @IsOptional()
  BETTER_AUTH_JWT_ISSUER?: string;

  @IsOptional()
  BETTER_AUTH_JWT_AUDIENCE?: string;

  @IsOptional()
  BETTER_AUTH_JWKS_URL?: string;

  @IsOptional()
  CORS_ORIGINS?: string;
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
