import { SpanKind, SpanStatusCode, trace } from '@opentelemetry/api';
import { Prisma } from '@prisma/client';

const tracer = trace.getTracer('hudson.prisma');

/**
 * One client span per Prisma query (`prisma User.findUnique`), inside the
 * request's (or race timer's) trace. Model and operation only, never query
 * text or values. Queries outside any trace (boot-time syncs, metric
 * sampling) aren't traced: on their own they are just noise.
 *
 * Prisma 5's own @prisma/instrumentation targets the 1.x tracing SDK and
 * crashes with the current one; switch to it when upgrading Prisma.
 */
export const traceQueries: Prisma.Middleware = (params, next) => {
  if (!trace.getActiveSpan()) return next(params);
  const name = params.model
    ? `prisma ${params.model}.${params.action}`
    : `prisma ${params.action}`;
  return tracer.startActiveSpan(
    name,
    {
      kind: SpanKind.CLIENT,
      attributes: {
        'db.system.name': 'postgresql',
        'db.operation.name': params.action,
        ...(params.model ? { 'db.collection.name': params.model } : {}),
      },
    },
    async span => {
      try {
        return await next(params);
      } catch (error) {
        span.recordException(error as Error);
        span.setStatus({ code: SpanStatusCode.ERROR });
        throw error;
      } finally {
        span.end();
      }
    },
  );
};
