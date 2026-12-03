import { IncomingMessage, ServerResponse } from 'node:http';
import { LoggerModule } from 'nestjs-pino';
import pino, { DestinationStream, Level, LevelWithSilent } from 'pino';
import { Options } from 'pino-http';
import { otelLogStream } from '../telemetry/log-export';
import { logExportEnabled } from '../telemetry/sdk';

/** Overridable in tests (`overrideProvider(LOG_OPTIONS)`) to capture logs. */
export const LOG_OPTIONS = Symbol('LOG_OPTIONS');

export type LogOptions = {
  level: LevelWithSilent;
  /** Human-readable output (local development only). */
  pretty: boolean;
  /** Where lines go; stdout when omitted. */
  stream?: DestinationStream;
  /** Also ship lines over OTLP (when telemetry is on). */
  exportLogs?: boolean;
};

export const LOG_LEVELS: LevelWithSilent[] = [
  'fatal',
  'error',
  'warn',
  'info',
  'debug',
  'trace',
  'silent',
];

export function logOptionsFromEnv(env = process.env): LogOptions {
  const environment = env.NODE_ENV ?? 'development';
  const fallback = environment === 'test' ? 'silent' : 'info';
  return {
    level: (env.LOG_LEVEL as LevelWithSilent) || fallback,
    pretty: environment === 'development',
    exportLogs: logExportEnabled(env),
  };
}

/**
 * Anything that could identify or authenticate someone. Log lines carry user
 * ids, never emails, passwords, tokens or cookies.
 */
export const REDACT_PATHS = [
  'password',
  'token',
  'email',
  '*.password',
  '*.token',
  '*.email',
  '*.authorization',
  '*.cookie',
  'req.headers',
];

type Req = IncomingMessage & { id?: string; user?: { id?: string } };

const isProbe = (req: IncomingMessage) =>
  req.url?.startsWith('/api/health') ?? false;

export function pinoHttpOptions(
  options: LogOptions,
): Options<Req, ServerResponse> {
  return {
    level: options.level,
    redact: { paths: REDACT_PATHS, censor: '[redacted]' },
    // Ids come from the requestId() middleware, which runs first.
    genReqId: req => req.id ?? 'unknown',
    // Logs written while handling a request carry just its id...
    quietReqLogger: true,
    customAttributeKeys: { reqId: 'requestId' },
    // ...and the one access line per request carries the rest.
    serializers: {
      req: (req: { method: string; url: string }) => ({
        method: req.method,
        url: req.url,
      }),
      res: (res: { statusCode: number }) => ({ statusCode: res.statusCode }),
    },
    customProps: req => (req.user?.id ? { userId: req.user.id } : {}),
    // Errors are logged once, with their stack, by the exception filter.
    customLogLevel: (): Level => 'info',
    customSuccessMessage: (req, res, ms) =>
      `${req.method} ${req.url} ${res.statusCode} ${ms}ms`,
    customErrorMessage: (req, res) =>
      `${req.method} ${req.url} ${res.statusCode}`,
    autoLogging: { ignore: isProbe },
  };
}

/** stdout (pretty in development), plus OTLP when telemetry is on. */
export function logDestination(options: LogOptions): DestinationStream {
  const local =
    options.stream ??
    (options.pretty
      ? // Development only (a dev dependency): loaded when needed.
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        (require('pino-pretty') as typeof import('pino-pretty'))({
          singleLine: true,
        })
      : pino.destination(1));
  if (!options.exportLogs) return local;
  return pino.multistream([
    { level: 'trace', stream: local },
    { level: 'trace', stream: otelLogStream() },
  ]);
}

/** Structured JSON logs (pino) for Nest's Logger and every HTTP request. */
export const LoggingModule = LoggerModule.forRootAsync({
  providers: [{ provide: LOG_OPTIONS, useFactory: () => logOptionsFromEnv() }],
  inject: [LOG_OPTIONS],
  useFactory: (options: LogOptions) => ({
    pinoHttp: [pinoHttpOptions(options), logDestination(options)],
  }),
});
