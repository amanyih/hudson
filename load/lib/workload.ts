/**
 * The traffic mix shared by every test type, and the targets a run must meet.
 *
 * Signed-in people are modelled as sessions (closed model, `ramping-vus`):
 * a typist or racer does one thing at a time. Anonymous page views arrive at a
 * set rate (open model, `ramping-arrival-rate`) whether or not the server is
 * keeping up, so a slow API shows up as latency and dropped iterations rather
 * than quietly lowering the load.
 */
import type { Options, Scenario } from 'k6/options';
import { envNumber } from './config.ts';

export { racer, typist, visitor } from './journeys.ts';

/** One step of a test's shape: reach `level` × peak over `duration`. */
export type Step = { duration: string; level: number };

/** Signed-in sessions are split this way between practice and racing. */
const TYPIST_SHARE = 0.75;

export type Peak = {
  /** Signed-in people at once at level 1 (USERS, default 100). */
  users: number;
  /** Anonymous page views per second at level 1 (VISITS, default 10). */
  visits: number;
};

export function peak(defaults: Partial<Peak> = {}): Peak {
  return {
    users: envNumber('USERS', defaults.users ?? 100),
    visits: envNumber('VISITS', defaults.visits ?? 10),
  };
}

/** The three journeys following `shape`, scaled to `peak`. */
export function scenarios(
  shape: Step[],
  { users, visits }: Peak,
): Record<string, Scenario> {
  const top = Math.max(...shape.map(s => s.level));
  const people = (share: number) =>
    shape.map(({ duration, level }) => ({
      duration,
      target: Math.round(users * share * level),
    }));
  // Arrival-rate VUs are pre-made; allow for slow responses (~2 s each).
  const visitorVUs = Math.max(5, Math.ceil(visits * top * 2));

  return {
    typists: {
      executor: 'ramping-vus',
      exec: 'typist',
      startVUs: 0,
      stages: people(TYPIST_SHARE),
      gracefulRampDown: '90s',
    },
    racers: {
      executor: 'ramping-vus',
      exec: 'racer',
      startVUs: 0,
      stages: people(1 - TYPIST_SHARE),
      // Let a race in progress reach its results.
      gracefulRampDown: '120s',
    },
    visitors: {
      executor: 'ramping-arrival-rate',
      exec: 'visitor',
      timeUnit: '1s',
      startRate: 0,
      preAllocatedVUs: visitorVUs,
      maxVUs: visitorVUs * 4,
      stages: shape.map(({ duration, level }) => ({
        duration,
        target: Math.round(visits * level),
      })),
    },
  };
}

/**
 * What "healthy" means for Hudson. A run that misses one exits non-zero.
 * `abortOnFail` on the error rate stops a run that has clearly broken.
 */
export const targets: Options['thresholds'] = {
  http_req_failed: [
    'rate<0.01',
    { threshold: 'rate<0.10', abortOnFail: true, delayAbortEval: '30s' },
  ],
  'http_req_duration{kind:read}': ['p(95)<300', 'p(99)<1000'],
  'http_req_duration{kind:write}': ['p(95)<500', 'p(99)<1500'],
  checks: ['rate>0.99'],
  socketio_ack_duration: ['p(95)<250'],
  socketio_connect_failures: ['count<1'],
  race_completed: ['rate>0.95'],
  // The load generator itself couldn't keep up: the numbers can't be trusted.
  dropped_iterations: ['count<1'],
};

/** Shared options; each test adds its own scenarios. */
export const base: Options = {
  thresholds: targets,
  summaryTrendStats: ['avg', 'med', 'p(90)', 'p(95)', 'p(99)', 'max'],
  // A page load fires its requests over ~6 connections, like a browser.
  batchPerHost: 6,
  tags: { stack: __ENV.STACK ?? 'local' },
};
