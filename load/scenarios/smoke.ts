/**
 * Smoke: one of each person, every journey once, pauses cut to 5%. Proves
 * the scripts and the stack work before anything bigger (~2 minutes).
 */
import type { Options } from 'k6/options';
import { base } from '../lib/workload.ts';

export { racer, typist, visitor } from '../lib/workload.ts';

const once = (exec: string) => ({
  executor: 'per-vu-iterations' as const,
  exec,
  vus: 1,
  iterations: 1,
  maxDuration: '4m',
  env: { PACE: '0.05' },
});

export const options: Options = {
  ...base,
  // A handful of requests to a just-started server: judge correctness, not
  // latency (load, stress, spike and soak hold the latency targets).
  thresholds: {
    http_req_failed: ['rate==0'],
    checks: ['rate==1'],
    race_completed: ['rate==1'],
    socketio_connect_failures: ['count<1'],
  },
  scenarios: {
    typists: once('typist'),
    // Two racers share one quick lobby, like real people.
    racers: { ...once('racer'), vus: 2 },
    visitors: { ...once('visitor'), iterations: 8 },
  },
};
