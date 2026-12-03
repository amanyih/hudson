/**
 * Soak: normal traffic for a long time (SOAK_HOURS, default 2) to surface
 * slow leaks: memory, database connections, timers, growing tables. Watch
 * Hudson's memory (docker stats) as well as the targets.
 */
import type { Options } from 'k6/options';
import { envNumber } from '../lib/config.ts';
import { base, peak, scenarios } from '../lib/workload.ts';

export { racer, typist, visitor } from '../lib/workload.ts';

const hours = envNumber('SOAK_HOURS', 2);

export const options: Options = {
  ...base,
  scenarios: scenarios(
    [
      { duration: '5m', level: 1 },
      { duration: `${Math.round(hours * 60)}m`, level: 1 },
      { duration: '2m', level: 0 },
    ],
    peak(),
  ),
};
