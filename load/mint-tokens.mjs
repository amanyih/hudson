#!/usr/bin/env node
/**
 * Makes a throwaway signing key and Better Auth-style JWTs for load tests.
 *
 *   node load/mint-tokens.mjs [--users 5000] [--hours 24]
 *
 * Writes load/.run/jwks.json (served to the load stack's Hudson, which then
 * trusts these tokens) and load/.run/tokens.json (read by k6). Users are
 * `load-user-<n>` with verified emails, so they rank like real typists.
 *
 * The key exists only in load/.run (git-ignored); only the load stack in
 * load/compose.yml points BETTER_AUTH_JWKS_URL at it. Never give a real
 * deployment this JWKS.
 */
import { chmod, mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { exportJWK, generateKeyPair, SignJWT } from 'jose';

/** Must match BETTER_AUTH_JWT_ISSUER / _AUDIENCE in load/compose.yml. */
export const ISSUER = 'http://load.test';
export const AUDIENCE = 'hudson';

const { values } = parseArgs({
  options: {
    users: { type: 'string', default: '5000' },
    hours: { type: 'string', default: '24' },
  },
});
const users = Number(values.users);
const hours = Number(values.hours);
if (!Number.isInteger(users) || users < 1 || !(hours > 0)) {
  console.error('Usage: mint-tokens.mjs [--users <n ≥ 1>] [--hours <h > 0>]');
  process.exit(1);
}

const out = join(dirname(fileURLToPath(import.meta.url)), '.run');
const reports = join(out, 'reports');
await mkdir(reports, { recursive: true });
// The k6 container runs as its own unprivileged user; let it write reports.
await chmod(reports, 0o777);

const kid = `load-${Date.now()}`;
const { privateKey, publicKey } = await generateKeyPair('EdDSA');
const jwk = { ...(await exportJWK(publicKey)), kid, alg: 'EdDSA', use: 'sig' };

const expires = Math.floor(Date.now() / 1000) + Math.round(hours * 3600);
const tokens = [];
for (let n = 1; n <= users; n++) {
  tokens.push(
    await new SignJWT({
      email: `load-user-${n}@load.test`,
      name: `Load User ${n}`,
      emailVerified: true,
    })
      .setProtectedHeader({ alg: 'EdDSA', kid })
      .setSubject(`load-user-${n}`)
      .setIssuer(ISSUER)
      .setAudience(AUDIENCE)
      .setIssuedAt()
      .setExpirationTime(expires)
      .sign(privateKey),
  );
}

await writeFile(join(out, 'jwks.json'), JSON.stringify({ keys: [jwk] }));
await writeFile(join(out, 'tokens.json'), JSON.stringify(tokens));
// A running Hudson fetches the new key by itself on the first unknown `kid`.
console.log(`Minted ${users} tokens valid for ${hours} h into ${out}`);
