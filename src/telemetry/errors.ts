/**
 * Error reports (Sentry), for failures that are ours: 5xx responses, socket
 * handler and race timer crashes, uncaught exceptions. Errors only, no
 * tracing (OpenTelemetry owns that). Each report carries the request id and
 * trace id, so it leads straight to the request's logs and trace. Off unless
 * SENTRY_DSN is set.
 *
 * Privacy: a report names the user by id only. No request bodies, headers,
 * cookies, IP addresses or emails are sent.
 */
import { trace } from '@opentelemetry/api';
import * as Sentry from '@sentry/node';
import type { ErrorEvent, NodeOptions } from '@sentry/node';
import { release } from './release';

type Env = Record<string, string | undefined>;

export type ErrorContext = {
  /** Where it happened: http, socket, race-timer... */
  source: string;
  requestId?: string;
  userId?: string;
  raceId?: string;
};

const EMAIL = /[^\s@"'<>]+@[^\s@"'<>]+\.[a-z]{2,}/gi;

/** Last line of defence against personal data leaving in a report. */
export function scrub(event: ErrorEvent): ErrorEvent {
  if (event.user) event.user = event.user.id ? { id: event.user.id } : {};
  delete event.request;
  delete event.breadcrumbs;
  for (const value of event.exception?.values ?? []) {
    if (value.value) value.value = value.value.replace(EMAIL, '[email]');
  }
  if (event.message) event.message = event.message.replace(EMAIL, '[email]');
  return event;
}

export function initErrorReporting(
  env: Env = process.env,
  options: { transport?: NodeOptions['transport'] } = {},
) {
  if (!env.SENTRY_DSN) return false;
  Sentry.initWithoutDefaultIntegrations({
    dsn: env.SENTRY_DSN,
    release: release(env),
    environment: env.SENTRY_ENVIRONMENT || env.NODE_ENV || 'development',
    // Collect nothing about people or requests automatically.
    dataCollection: {
      userInfo: false,
      cookies: false,
      httpHeaders: false,
      httpBodies: [],
      urlQueryParams: false,
    },
    // Only what's needed to report errors well; nothing that records
    // requests, console output or outgoing calls.
    integrations: [
      Sentry.eventFiltersIntegration(),
      Sentry.functionToStringIntegration(),
      Sentry.linkedErrorsIntegration(),
      Sentry.dedupeIntegration(),
      Sentry.contextLinesIntegration(),
      Sentry.nodeContextIntegration(),
      Sentry.onUncaughtExceptionIntegration(),
      Sentry.onUnhandledRejectionIntegration(),
    ],
    beforeSend: scrub,
    ...(options.transport ? { transport: options.transport } : {}),
  });
  return true;
}

function activeTraceId() {
  const context = trace.getActiveSpan()?.spanContext();
  return context && trace.isSpanContextValid(context)
    ? context.traceId
    : undefined;
}

export const errorReporter = {
  /** Report an unexpected error; a no-op when reporting is off. */
  capture(error: unknown, context: ErrorContext): string | undefined {
    if (!Sentry.isInitialized()) return undefined;
    const { source, requestId, userId, raceId } = context;
    const tags = Object.fromEntries(
      Object.entries({
        source,
        request_id: requestId,
        trace_id: activeTraceId(),
        race_id: raceId,
      }).filter(([, v]) => v !== undefined),
    );
    return Sentry.captureException(error, {
      tags,
      ...(userId ? { user: { id: userId } } : {}),
    });
  },

  /** Send what's queued (shutdown). */
  async flush(timeoutMs = 2_000) {
    if (Sentry.isInitialized()) await Sentry.close(timeoutMs);
  },
};
