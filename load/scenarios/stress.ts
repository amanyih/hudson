/**
 * Stress: steps up to 4× the expected peak to find where Hudson stops
 * meeting its targets, and what gives first. Expect thresholds to fail; read
 * the report for the level at which latency or errors turned.
 */
import type { Options } from 'k6/options';
import { base, peak, scenarios } from '../lib/workload.ts';

export { racer, typist, visitor } from '../lib/workload.ts';

export const options: Options = {
  ...base,
  scenarios: scenarios(
    [
      { duration: '2m', level: 1 },
      { duration: '3m', level: 1 },
      { duration: '2m', level: 2 },
      { duration: '3m', level: 2 },
      { duration: '2m', level: 3 },
      { duration: '3m', level: 3 },
      { duration: '2m', level: 4 },
      { duration: '3m', level: 4 },
      { duration: '2m', level: 0 },
    ],
    peak(),
  ),
};
