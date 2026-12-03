/**
 * Seed: gives the load stack's database a realistic amount of history, so
 * leaderboards, boards and stats are measured against full tables rather
 * than empty ones. Signs in SEED_USERS load users (default 1000) and saves
 * SEED_RESULTS practice results each (default 20): about 10 minutes with
 * Hudson on one CPU.
 *
 * Run through `load/run.sh seed`, which lifts the per-user result limit for
 * the duration (seeding saves results far faster than a person could).
 */
import type { Options } from 'k6/options';
import exec from 'k6/execution';
import { practiceResult } from '../../test/fixtures/practice-result.ts';
import { request } from '../lib/api.ts';
import { between, envNumber, pick, tokenAt } from '../lib/config.ts';

const users = envNumber('SEED_USERS', 1000);
const results = envNumber('SEED_RESULTS', 20);

export const options: Options = {
  scenarios: {
    seed: {
      executor: 'shared-iterations',
      vus: envNumber('SEED_VUS', 40),
      iterations: users,
      maxDuration: '60m',
    },
  },
  thresholds: { http_req_failed: ['rate<0.001'], checks: ['rate>0.999'] },
};

export default function () {
  const token = tokenAt(exec.scenario.iterationInTest);
  // The first request provisions the user, as the site's first visit does.
  request({ method: 'GET', path: '/user/me', name: 'GET /user/me', token });
  // One at a time, as a person saves them (parallel saves for one user would
  // contend on that user's row in a way real traffic never does).
  for (let saved = 0; saved < results; saved++) {
    const seconds = pick([15, 30, 30, 60]);
    request({
      method: 'POST',
      path: '/result',
      name: 'POST /result',
      token,
      body: practiceResult({
        wpm: Math.round(between(30, 130)),
        submode: seconds,
      }),
    });
  }
}
