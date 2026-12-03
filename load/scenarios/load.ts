/**
 * Load: the traffic we expect at a busy hour, held long enough to settle.
 * Must meet every target in lib/workload.ts. Peak: USERS signed-in people
 * (default 100) and VISITS anonymous page views a second (default 10).
 */
import type { Options } from 'k6/options';
import { base, peak, scenarios } from '../lib/workload.ts';

export { racer, typist, visitor } from '../lib/workload.ts';

export const options: Options = {
  ...base,
  scenarios: scenarios(
    [
      { duration: '3m', level: 1 },
      { duration: '10m', level: 1 },
      { duration: '2m', level: 0 },
    ],
    peak(),
  ),
};
