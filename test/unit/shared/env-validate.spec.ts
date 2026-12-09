import { describe, expect, it } from 'vitest';
import { validate } from '../../../src/shared/env.validate';

const required = {
  NODE_ENV: 'production',
  PORT: '5000',
  DATABASE_URL: 'postgresql://u:p@db:5432/hudson',
  BETTER_AUTH_JWKS_URL: 'http://site:3000/api/auth/jwks',
};

describe('validate (environment)', () => {
  it('accepts the required settings alone', () => {
    const env = validate(required);
    expect(env.PORT).toBe(5000);
    expect(env.SENTRY_DSN).toBeUndefined();
  });

  it('treats empty optional settings as not set', () => {
    const env = validate({
      ...required,
      SENTRY_DSN: '',
      OTEL_EXPORTER_OTLP_ENDPOINT: '',
      PUBLIC_CACHE_MS: '',
      LOG_LEVEL: '',
    });
    expect(env.SENTRY_DSN).toBeUndefined();
    expect(env.OTEL_EXPORTER_OTLP_ENDPOINT).toBeUndefined();
    expect(env.PUBLIC_CACHE_MS).toBeUndefined();
  });

  it('keeps checking settings that are given', () => {
    expect(() => validate({ ...required, SENTRY_DSN: 'not a url' })).toThrow(
      /SENTRY_DSN/,
    );
    expect(() => validate({ ...required, LOG_LEVEL: 'loud' })).toThrow(
      /LOG_LEVEL/,
    );
  });

  it('refuses an empty required setting', () => {
    expect(() => validate({ ...required, DATABASE_URL: '' })).toThrow(
      /DATABASE_URL/,
    );
  });
});
