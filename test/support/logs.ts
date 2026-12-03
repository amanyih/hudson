/**
 * Captures the API's JSON log lines so tests can assert on them.
 *
 *   const logs = captureLogs();
 *   const app = setUpApp({ override: logs.override });
 *   ...
 *   expect(logs.find(l => l.msg === 'Socket connected')).toMatchObject(...)
 */
import { Writable } from 'node:stream';
import type { TestingModuleBuilder } from '@nestjs/testing';
import { beforeEach } from 'vitest';
import { LOG_OPTIONS, LogOptions } from '../../src/logging/logging.module';

export type LogLine = Record<string, any> & {
  level: number;
  msg?: string;
  time: number;
};

/** pino's numeric levels. */
export const LEVEL = { debug: 20, info: 30, warn: 40, error: 50 } as const;

export function captureLogs() {
  const lines: LogLine[] = [];
  const stream = new Writable({
    write(chunk, _encoding, done) {
      for (const line of String(chunk).split('\n').filter(Boolean)) {
        lines.push(JSON.parse(line));
      }
      done();
    },
  });
  const options: LogOptions = { level: 'debug', pretty: false, stream };

  beforeEach(() => {
    lines.length = 0;
  });

  return {
    lines,
    /** The raw output, for "this never appears anywhere" checks. */
    text: () => lines.map(l => JSON.stringify(l)).join('\n'),
    override: (builder: TestingModuleBuilder) =>
      builder.overrideProvider(LOG_OPTIONS).useValue(options),
    /** Lines for one request. */
    forRequest: (requestId: string) =>
      lines.filter(l => l.requestId === requestId),
    /** The access-log line for one request. */
    access: (requestId: string) =>
      lines.find(l => l.requestId === requestId && l.res),
    /** Log lines arrive just after the response; wait for them. */
    async settle() {
      await new Promise(resolve => setImmediate(resolve));
    },
  };
}
