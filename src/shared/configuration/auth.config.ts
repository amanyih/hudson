import { registerAs } from '@nestjs/config';
import { AuthConfig, Config } from '../types/config.type';

export default registerAs(Config.AUTH, (): AuthConfig => ({
  jwt: {
    issuer: process.env.BETTER_AUTH_JWT_ISSUER,
    audience: process.env.BETTER_AUTH_JWT_AUDIENCE || 'hudson',
    jwksUrl: process.env.BETTER_AUTH_JWKS_URL,
  },
}));
