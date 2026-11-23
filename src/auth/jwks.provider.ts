import { Provider } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createRemoteJWKSet, JWTVerifyGetKey } from 'jose';
import { AuthConfig, Config } from '../shared/types/config.type';

export const JWKS = Symbol('JWKS');
export type JwksResolver = JWTVerifyGetKey;

/**
 * Key set used to verify Better Auth JWTs. Remote (cached by jose) in
 * production; tests override it with a local key set.
 */
export const jwksProvider: Provider = {
  provide: JWKS,
  inject: [ConfigService],
  useFactory: (config: ConfigService): JwksResolver | null => {
    const url = config.get<AuthConfig>(Config.AUTH).jwt.jwksUrl;
    return url ? createRemoteJWKSet(new URL(url)) : null;
  },
};
