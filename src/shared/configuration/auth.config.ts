import { registerAs } from '@nestjs/config';
import { AuthConfig } from '../types/config.type';
import { Config } from '../types/config.type';
export default registerAs(Config.AUTH, (): AuthConfig => ({
  jwt: {
    secret: process.env.JWT_SECRET,
    expiresIn: process.env.JWT_EXPIRES_IN,
    issuer: process.env.BETTER_AUTH_JWT_ISSUER,
    audience: process.env.BETTER_AUTH_JWT_AUDIENCE || 'hudson',
    jwksUrl: process.env.BETTER_AUTH_JWKS_URL,
  },

  google: {
    clientId: process.env.GOOGLE_CLIENT_ID,
    clientSecret: process.env.GOOGLE_CLIENT_SECRET,
  },
}));
