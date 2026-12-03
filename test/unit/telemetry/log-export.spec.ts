import { logs, SeverityNumber } from '@opentelemetry/api';
import {
  InMemoryLogRecordExporter,
  LoggerProvider,
  SimpleLogRecordProcessor,
} from '@opentelemetry/sdk-logs';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { otelLogStream, toLogRecord } from '../../../src/telemetry/log-export';

const TRACE = '0af7651916cd43dd8448eb211c80319c';
const SPAN = 'b7ad6b7169203331';

describe('toLogRecord', () => {
  it('maps a pino line to an OpenTelemetry record', () => {
    const record = toLogRecord({
      level: 40,
      time: 1_700_000_000_000,
      msg: 'GET /api/user/me 401',
      pid: 1,
      hostname: 'box',
      requestId: 'r1',
      context: 'HTTP',
    });
    expect(record).toEqual({
      timestamp: 1_700_000_000_000,
      severityNumber: SeverityNumber.WARN,
      severityText: 'WARN',
      body: 'GET /api/user/me 401',
      attributes: { requestId: 'r1', context: 'HTTP' },
    });
  });

  it.each([
    [10, SeverityNumber.TRACE],
    [20, SeverityNumber.DEBUG],
    [30, SeverityNumber.INFO],
    [50, SeverityNumber.ERROR],
    [60, SeverityNumber.FATAL],
  ])('maps pino level %i', (level, severity) => {
    expect(toLogRecord({ level }).severityNumber).toBe(severity);
  });

  it('turns logged errors into exception attributes', () => {
    const { attributes } = toLogRecord({
      level: 50,
      err: { type: 'Error', message: 'boom', stack: 'Error: boom\n  at x' },
    });
    expect(attributes).toEqual({
      'exception.type': 'Error',
      'exception.message': 'boom',
      'exception.stacktrace': 'Error: boom\n  at x',
    });
  });

  it("ties the record to the line's trace", () => {
    const record = toLogRecord({
      msg: 'x',
      trace_id: TRACE,
      span_id: SPAN,
      trace_flags: '01',
    });
    expect(record.attributes).toEqual({});
    expect(record.context).toBeDefined();
  });

  it('leaves records outside a trace unattached', () => {
    expect(toLogRecord({ msg: 'boot' }).context).toBeUndefined();
    expect(
      toLogRecord({ msg: 'x', trace_id: 'nonsense', span_id: SPAN }).context,
    ).toBeUndefined();
  });
});

describe('otelLogStream', () => {
  const exporter = new InMemoryLogRecordExporter();
  let provider: LoggerProvider;

  beforeAll(() => {
    provider = new LoggerProvider({
      processors: [new SimpleLogRecordProcessor({ exporter })],
    });
    logs.setGlobalLoggerProvider(provider);
  });
  afterAll(async () => {
    await provider.shutdown();
    logs.disable();
  });
  beforeEach(() => exporter.reset());

  const write = (stream: NodeJS.WritableStream, text: string) =>
    new Promise<void>(resolve => stream.write(text, () => resolve()));

  it('sends each JSON line with its trace context', async () => {
    const stream = otelLogStream();
    await write(
      stream,
      [
        JSON.stringify({
          level: 30,
          msg: 'one',
          trace_id: TRACE,
          span_id: SPAN,
          trace_flags: '01',
        }),
        JSON.stringify({ level: 50, msg: 'two' }),
        '',
      ].join('\n'),
    );
    await provider.forceFlush();
    const records = exporter.getFinishedLogRecords();
    expect(records.map(r => r.body)).toEqual(['one', 'two']);
    expect(records[0].spanContext).toMatchObject({
      traceId: TRACE,
      spanId: SPAN,
    });
    expect(records[1].spanContext).toBeUndefined();
    expect(records[1].severityText).toBe('ERROR');
  });

  it('skips anything that is not JSON without breaking the stream', async () => {
    const stream = otelLogStream();
    await write(stream, 'not json\n');
    await write(stream, JSON.stringify({ msg: 'after' }) + '\n');
    await provider.forceFlush();
    expect(exporter.getFinishedLogRecords().map(r => r.body)).toEqual([
      'after',
    ]);
  });
});
