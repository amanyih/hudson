import { SpanKind, SpanStatusCode, trace } from '@opentelemetry/api';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { traceQueries } from '../../../src/telemetry/prisma-tracing';
import { inSpan } from '../../../src/telemetry/tracing';
import { inMemoryTracing } from '../../support/telemetry';

describe('tracing helpers', () => {
  let tracing: ReturnType<typeof inMemoryTracing>;
  beforeEach(() => {
    tracing = inMemoryTracing();
  });
  afterEach(() => tracing.stop());

  describe('inSpan', () => {
    it('runs background work as a new trace and returns its result', async () => {
      const result = await trace
        .getTracer('t')
        .startActiveSpan('request', async parent => {
          const value = await inSpan(
            'race.finalize',
            { 'race.id': 'r1' },
            async () => 7,
          );
          parent.end();
          return value;
        });
      expect(result).toBe(7);
      const span = (await tracing.spans()).find(
        s => s.name === 'race.finalize',
      )!;
      expect(span.attributes).toEqual({ 'race.id': 'r1' });
      expect(span.parentSpanContext).toBeUndefined();
    });

    it('marks the span failed and rethrows', async () => {
      await expect(
        inSpan('race.begin', {}, async () => {
          throw new Error('db gone');
        }),
      ).rejects.toThrow('db gone');
      const [span] = await tracing.spans();
      expect(span.status.code).toBe(SpanStatusCode.ERROR);
      expect(span.events[0].name).toBe('exception');
    });
  });

  describe('traceQueries (Prisma middleware)', () => {
    const params = (model?: string, action = 'findMany') =>
      ({
        model,
        action,
        args: {},
        dataPath: [],
        runInTransaction: false,
      }) as never;

    it('adds a client span per query inside a trace, without query values', async () => {
      await inSpan('request', {}, () =>
        traceQueries(params('User', 'findUnique'), async () => ({ id: 1 })),
      );
      const query = (await tracing.spans()).find(
        s => s.name === 'prisma User.findUnique',
      )!;
      expect(query.kind).toBe(SpanKind.CLIENT);
      expect(query.attributes).toEqual({
        'db.system.name': 'postgresql',
        'db.operation.name': 'findUnique',
        'db.collection.name': 'User',
      });
      const parent = (await tracing.spans()).find(s => s.name === 'request')!;
      expect(query.spanContext().traceId).toBe(parent.spanContext().traceId);
    });

    it('names raw queries by operation', async () => {
      await inSpan('request', {}, () =>
        traceQueries(params(undefined, 'queryRaw'), async () => []),
      );
      expect((await tracing.spans()).map(s => s.name)).toContain(
        'prisma queryRaw',
      );
    });

    it('records failed queries', async () => {
      await expect(
        inSpan('request', {}, () =>
          traceQueries(params('Race'), async () => {
            throw new Error('deadlock');
          }),
        ),
      ).rejects.toThrow('deadlock');
      const query = (await tracing.spans()).find(
        s => s.name === 'prisma Race.findMany',
      )!;
      expect(query.status.code).toBe(SpanStatusCode.ERROR);
    });

    it('skips queries outside any trace (boot, metric sampling)', async () => {
      expect(
        await traceQueries(params('Badge', 'upsert'), async () => 'ok'),
      ).toBe('ok');
      expect(await tracing.spans()).toEqual([]);
    });
  });
});
