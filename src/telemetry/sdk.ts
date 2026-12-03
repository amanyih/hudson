/**
 * OpenTelemetry: traces, metrics and logs, exported over OTLP (or exposed for
 * Prometheus). Configured with the standard OTEL_* variables, so moving to
 * another host or vendor is only a change of settings. Off unless an
 * exporter is configured; tests and local runs export nothing.
 *
 * Common settings:
 *   OTEL_EXPORTER_OTLP_ENDPOINT   e.g. http://otel-lgtm:4318 or a vendor's OTLP URL
 *   OTEL_EXPORTER_OTLP_HEADERS    e.g. Authorization=Basic ... (vendor auth)
 *   OTEL_TRACES_SAMPLER(_ARG)     e.g. parentbased_traceidratio / 0.2
 *   OTEL_METRICS_EXPORTER         otlp (default) | prometheus | console | none
 *   OTEL_SDK_DISABLED=true        switch it all off
 */
import { IncomingMessage } from 'node:http';
import {
  ExpressInstrumentation,
  ExpressLayerType,
} from '@opentelemetry/instrumentation-express';
import { HttpInstrumentation } from '@opentelemetry/instrumentation-http';
import { NestInstrumentation } from '@opentelemetry/instrumentation-nestjs-core';
import { PinoInstrumentation } from '@opentelemetry/instrumentation-pino';
import { RuntimeNodeInstrumentation } from '@opentelemetry/instrumentation-runtime-node';
import { SocketIoInstrumentation } from '@opentelemetry/instrumentation-socket.io';
import { resourceFromAttributes } from '@opentelemetry/resources';
import { NodeSDK } from '@opentelemetry/sdk-node';
import { RaceEvents } from '../race/events/race-event.enum';
import { release } from './release';

type Env = Record<string, string | undefined>;

const EXPORTER_SETTINGS = [
  'OTEL_EXPORTER_OTLP_ENDPOINT',
  'OTEL_EXPORTER_OTLP_TRACES_ENDPOINT',
  'OTEL_TRACES_EXPORTER',
  'OTEL_METRICS_EXPORTER',
  'OTEL_LOGS_EXPORTER',
];

export function telemetryEnabled(env: Env = process.env) {
  if (env.OTEL_SDK_DISABLED === 'true') return false;
  return EXPORTER_SETTINGS.some(name => Boolean(env[name]));
}

/** Log lines go out over OTLP too, unless OTEL_LOGS_EXPORTER=none. */
export function logExportEnabled(env: Env = process.env) {
  return telemetryEnabled(env) && env.OTEL_LOGS_EXPORTER !== 'none';
}

/** Probes run every few seconds and say nothing about real traffic. */
export const isProbe = (url = '') => url.startsWith('/api/health');

/**
 * Live typing progress is many tiny events a second per racer: counted in
 * metrics, not traced one by one.
 */
export const UNTRACED_SOCKET_EVENTS = [
  RaceEvents.PROGRESS,
  RaceEvents.PROGRESS_BATCH,
];

export function instrumentations() {
  return [
    new HttpInstrumentation({
      ignoreIncomingRequestHook: (req: IncomingMessage) => isProbe(req.url),
    }),
    // Route handlers only; a span per middleware (helmet, cors...) is noise.
    new ExpressInstrumentation({
      ignoreLayersType: [ExpressLayerType.MIDDLEWARE],
    }),
    new NestInstrumentation(),
    new SocketIoInstrumentation({
      onIgnoreEventList: UNTRACED_SOCKET_EVENTS,
      emitIgnoreEventList: UNTRACED_SOCKET_EVENTS,
    }),
    // Adds trace_id/span_id to every log line; log-export.ts ships them.
    new PinoInstrumentation({ disableLogSending: true }),
    // Event-loop delay and utilisation, GC and heap.
    new RuntimeNodeInstrumentation(),
  ];
}

export function serviceAttributes(env: Env = process.env) {
  return {
    'service.version': release(env),
    'deployment.environment.name':
      env.DEPLOYMENT_ENVIRONMENT || env.NODE_ENV || 'development',
  };
}

let sdk: NodeSDK | undefined;

/** Must run before the app's modules load (see instrument.ts). */
export function startTelemetry(env: Env = process.env) {
  if (sdk || !telemetryEnabled(env)) return sdk;
  // Stable HTTP metric and attribute names (http.server.request.duration).
  env.OTEL_SEMCONV_STABILITY_OPT_IN ??= 'http';
  sdk = new NodeSDK({
    serviceName: env.OTEL_SERVICE_NAME || 'hudson',
    // Merged with what the SDK detects (host, process, OTEL_RESOURCE_ATTRIBUTES).
    resource: resourceFromAttributes(serviceAttributes(env)),
    instrumentations: instrumentations(),
  });
  sdk.start();
  return sdk;
}

/** Sends whatever is still buffered; called on shutdown. */
export async function stopTelemetry() {
  await sdk?.shutdown();
  sdk = undefined;
}
