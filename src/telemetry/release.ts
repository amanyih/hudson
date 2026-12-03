import { readFileSync } from 'node:fs';
import { join } from 'node:path';

type Env = Record<string, string | undefined>;

/**
 * Which build is running: the commit it was built from (GIT_SHA, set by the
 * container build), else the package version. The same value tags traces,
 * metrics and error reports, so a regression can be pinned to a release.
 */
export function release(env: Env = process.env) {
  if (env.GIT_SHA) return env.GIT_SHA;
  try {
    const pkg = JSON.parse(
      readFileSync(join(__dirname, '..', '..', 'package.json'), 'utf8'),
    );
    return `hudson@${pkg.version}`;
  } catch {
    return 'hudson@unknown';
  }
}
