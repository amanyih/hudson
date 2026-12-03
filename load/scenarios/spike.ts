/**
 * Spike: a sudden 5× rush (a link going around), then back to normal. Does
 * Hudson survive it, and does it recover once the rush is over?
 */
import type { Options } from 'k6/options';
import { base, peak, scenarios } from '../lib/workload.ts';

export { racer, typist, visitor } from '../lib/workload.ts';

export const options: Options = {
  ...base,
  scenarios: scenarios(
    [
      { duration: '1m', level: 1 },
      { duration: '2m', level: 1 },
      { duration: '20s', level: 5 },
      { duration: '2m', level: 5 },
      { duration: '20s', level: 1 },
      { duration: '3m', level: 1 },
      { duration: '1m', level: 0 },
    ],
    peak(),
  ),
};
