/**
 * Ships log lines over OTLP next to stdout, each tied to its trace.
 *
 * The pino instrumentation adds trace_id/span_id to every line; this stream
 * turns each JSON line into an OpenTelemetry log record carrying that trace
 * context. (The instrumentation's own sender relies on the active context
 * when its stream gets round to a line, which bursts of logs lose.)
 */
import { Writable } from 'node:stream';
import {
  isSpanContextValid,
  LogRecord,
  logs,
  ROOT_CONTEXT,
  SeverityNumber,
  trace,
  TraceFlags,
} from '@opentelemetry/api';

const SEVERITY: Record<number, [SeverityNumber, string]> = {
  10: [SeverityNumber.TRACE, 'TRACE'],
  20: [SeverityNumber.DEBUG, 'DEBUG'],
  30: [SeverityNumber.INFO, 'INFO'],
  40: [SeverityNumber.WARN, 'WARN'],
  50: [SeverityNumber.ERROR, 'ERROR'],
  60: [SeverityNumber.FATAL, 'FATAL'],
};

type Line = Record<string, unknown> & {
  level?: number;
  time?: number;
  msg?: string;
  trace_id?: string;
  span_id?: string;
  trace_flags?: string;
  err?: { type?: string; message?: string; stack?: string };
};

export function toLogRecord(line: Line): LogRecord {
  const {
    level = 30,
    time = Date.now(),
    msg,
    trace_id,
    span_id,
    trace_flags,
    err,
    ...fields
  } = line;
  // Process and host are on the telemetry resource already.
  const { pid, hostname, ...rest } = fields;
  void pid;
  void hostname;
  const [severityNumber, severityText] = SEVERITY[level] ?? [
    SeverityNumber.UNSPECIFIED,
    String(level),
  ];
  const attributes: Record<string, any> = { ...rest };
  if (err) {
    if (err.type) attributes['exception.type'] = err.type;
    if (err.message) attributes['exception.message'] = err.message;
    if (err.stack) attributes['exception.stacktrace'] = err.stack;
  }
  const spanContext = {
    traceId: trace_id ?? '',
    spanId: span_id ?? '',
    traceFlags: trace_flags ? parseInt(trace_flags, 16) : TraceFlags.NONE,
  };
  return {
    timestamp: time,
    severityNumber,
    severityText,
    body: msg,
    attributes,
    ...(isSpanContextValid(spanContext)
      ? { context: trace.setSpanContext(ROOT_CONTEXT, spanContext) }
      : {}),
  };
}

/** A pino destination that sends each line to the global LoggerProvider. */
export function otelLogStream() {
  const logger = logs.getLogger('hudson');
  return new Writable({
    write(chunk, _encoding, done) {
      for (const text of String(chunk).split('\n')) {
        if (!text) continue;
        try {
          logger.emit(toLogRecord(JSON.parse(text)));
        } catch {
          // Not JSON (shouldn't happen): it is still on stdout.
        }
      }
      done();
    },
  });
}
