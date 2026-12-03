/**
 * Better Auth stand-in: tokens signed with a key pair made for the tests,
 * and the JWKS the API verifies them with.
 */
import {
  createLocalJWKSet,
  exportJWK,
  generateKeyPair,
  KeyLike,
  SignJWT,
} from 'jose';

let keys:
  | {
      privateKey: KeyLike;
      jwks: ReturnType<typeof createLocalJWKSet>;
      /** The key set as the site serves it at /api/auth/jwks. */
      published: { keys: object[] };
    }
  | undefined;

export async function signingKeys() {
  if (!keys) {
    const { privateKey, publicKey } = await generateKeyPair('EdDSA');
    const jwk = { ...(await exportJWK(publicKey)), kid: 'test', alg: 'EdDSA' };
    keys = {
      privateKey,
      jwks: createLocalJWKSet({ keys: [jwk] }),
      published: { keys: [jwk] },
    };
  }
  return keys;
}

export type SignOptions = { expired?: boolean; issuer?: string };

/** A JWT as Better Auth issues it (issuer, audience, five minutes). */
export async function sign(
  claims: Record<string, unknown>,
  opts: SignOptions = {},
): Promise<string> {
  const { privateKey } = await signingKeys();
  return new SignJWT(claims)
    .setProtectedHeader({ alg: 'EdDSA', kid: 'test' })
    .setIssuer(opts.issuer ?? process.env.BETTER_AUTH_JWT_ISSUER ?? '')
    .setAudience(process.env.BETTER_AUTH_JWT_AUDIENCE ?? '')
    .setIssuedAt()
    .setExpirationTime(opts.expired ? Math.floor(Date.now() / 1000) - 60 : '5m')
    .sign(privateKey);
}

export const bearer = (token: string) => ({
  Authorization: `Bearer ${token}`,
});
