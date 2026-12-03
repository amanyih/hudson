import { IncomingMessage } from 'node:http';
import { describe, expect, it } from 'vitest';
import { RaceEvents } from '../../../src/race/events/race-event.enum';
import { release } from '../../../src/telemetry/release';
import {
  instrumentations,
  isProbe,
  logExportEnabled,
  serviceAttributes,
  telemetryEnabled,
  UNTRACED_SOCKET_EVENTS,
} from '../../../src/telemetry/sdk';

describe('telemetryEnabled', () => {
  it('is off with no exporter configured (local runs, tests, CI)', () => {
    expect(telemetryEnabled({})).toBe(false);
    expect(telemetryEnabled({ NODE_ENV: 'production' })).toBe(false);
  });

  it.each([
    'OTEL_EXPORTER_OTLP_ENDPOINT',
    'OTEL_EXPORTER_OTLP_TRACES_ENDPOINT',
    'OTEL_TRACES_EXPORTER',
    'OTEL_METRICS_EXPORTER',
    'OTEL_LOGS_EXPORTER',
  ])('is on once %s is set', name => {
    expect(telemetryEnabled({ [name]: 'x' })).toBe(true);
  });

  it('can be switched off outright', () => {
    expect(
      telemetryEnabled({
        OTEL_EXPORTER_OTLP_ENDPOINT: 'http://collector:4318',
        OTEL_SDK_DISABLED: 'true',
      }),
    ).toBe(false);
  });
});

describe('logExportEnabled', () => {
  const on = { OTEL_EXPORTER_OTLP_ENDPOINT: 'http://collector:4318' };

  it('ships logs whenever telemetry is on', () => {
    expect(logExportEnabled(on)).toBe(true);
    expect(logExportEnabled({})).toBe(false);
  });

  it('keeps logs on stdout only with OTEL_LOGS_EXPORTER=none', () => {
    expect(logExportEnabled({ ...on, OTEL_LOGS_EXPORTER: 'none' })).toBe(false);
  });
});

describe('release and service attributes', () => {
  it('names the build by commit', () => {
    expect(release({ GIT_SHA: '6300d57' })).toBe('6300d57');
  });

  it('falls back to the package version', () => {
    expect(release({})).toMatch(/^hudson@\d+\.\d+\.\d+$/);
  });

  it('tags telemetry with release and environment', () => {
    expect(
      serviceAttributes({ GIT_SHA: 'abc', NODE_ENV: 'production' }),
    ).toEqual({
      'service.version': 'abc',
      'deployment.environment.name': 'production',
    });
    expect(
      serviceAttributes({
        GIT_SHA: 'abc',
        NODE_ENV: 'production',
        DEPLOYMENT_ENVIRONMENT: 'staging',
      })['deployment.environment.name'],
    ).toBe('staging');
  });
});

describe('instrumentations', () => {
  const byName = (name: string) =>
    instrumentations().find(i => i.instrumentationName.endsWith(name))!;

  it('traces HTTP but not health probes', () => {
    expect(isProbe('/api/health/live')).toBe(true);
    expect(isProbe('/api/health')).toBe(true);
    expect(isProbe('/api/user/me')).toBe(false);
    const ignore = (byName('instrumentation-http').getConfig() as any)
      .ignoreIncomingRequestHook;
    expect(ignore({ url: '/api/health/ready' } as IncomingMessage)).toBe(true);
    expect(ignore({ url: '/api/race/pulse' } as IncomingMessage)).toBe(false);
  });

  it('traces route handlers, not every middleware', () => {
    expect(
      (byName('instrumentation-express').getConfig() as any).ignoreLayersType,
    ).toEqual(['middleware']);
  });

  it('leaves per-keystroke race progress out of traces', () => {
    expect(UNTRACED_SOCKET_EVENTS).toEqual([
      RaceEvents.PROGRESS,
      RaceEvents.PROGRESS_BATCH,
    ]);
    const config = byName('instrumentation-socket.io').getConfig() as any;
    expect(config.onIgnoreEventList).toEqual(UNTRACED_SOCKET_EVENTS);
    expect(config.emitIgnoreEventList).toEqual(UNTRACED_SOCKET_EVENTS);
  });

  it('puts trace ids in log lines and leaves shipping them to our stream', () => {
    expect(
      (byName('instrumentation-pino').getConfig() as any).disableLogSending,
    ).toBe(true);
  });

  it('records runtime health (event loop, GC, heap) and Nest handlers', () => {
    expect(byName('instrumentation-runtime-node')).toBeDefined();
    expect(byName('instrumentation-nestjs-core')).toBeDefined();
  });
});
