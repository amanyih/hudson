/**
 * In-memory OpenTelemetry for tests: what the app would export, collected
 * on demand.
 *
 *   const metrics = captureMetrics();   // before setUpApp(), so it's in place at boot
 *   ...
 *   expect(await metrics.sum('hudson.result.saved', { kind: 'free' })).toBe(1);
 */
import { context, metrics, trace } from '@opentelemetry/api';
import { AsyncLocalStorageContextManager } from '@opentelemetry/context-async-hooks';
import {
  AggregationTemporality,
  DataPointType,
  MeterProvider,
  MetricReader,
} from '@opentelemetry/sdk-metrics';
import {
  TracerProvider,
  InMemorySpanExporter,
  SimpleSpanProcessor,
} from '@opentelemetry/sdk-trace';
import { afterAll, beforeAll } from 'vitest';

class TestReader extends MetricReader {
  constructor() {
    super({
      aggregationTemporalitySelector: () => AggregationTemporality.CUMULATIVE,
    });
  }
  protected async onForceFlush() {}
  protected async onShutdown() {}
}

type Attrs = Record<string, unknown>;

const matches = (attributes: Attrs, wanted: Attrs) =>
  Object.entries(wanted).every(([k, v]) => attributes[k] === v);

/** A fresh in-memory meter provider, registered globally. */
export function inMemoryMetrics() {
  const reader = new TestReader();
  const provider = new MeterProvider({ readers: [reader] });
  metrics.disable();
  metrics.setGlobalMeterProvider(provider);

  async function points(name: string) {
    const { resourceMetrics } = await reader.collect();
    return resourceMetrics.scopeMetrics
      .flatMap(s => s.metrics)
      .filter(m => m.descriptor.name === name)
      .flatMap(m => m.dataPoints.map(p => ({ type: m.dataPointType, ...p })));
  }

  return {
    provider,
    /** Counter total (0 if never recorded) for points matching `attributes`. */
    async sum(name: string, attributes: Attrs = {}) {
      return (await points(name))
        .filter(p => matches(p.attributes, attributes))
        .reduce((total, p) => total + (p.value as number), 0);
    },
    /** Latest gauge value, or undefined. */
    async gauge(name: string, attributes: Attrs = {}) {
      const point = (await points(name)).find(p =>
        matches(p.attributes, attributes),
      );
      return point?.value as number | undefined;
    },
    /** Histogram samples count and sum. */
    async histogram(name: string, attributes: Attrs = {}) {
      const found = (await points(name)).filter(
        p =>
          p.type === DataPointType.HISTOGRAM &&
          matches(p.attributes, attributes),
      );
      return found.reduce(
        (acc, p) => {
          const v = p.value as { count: number; sum?: number };
          return { count: acc.count + v.count, sum: acc.sum + (v.sum ?? 0) };
        },
        { count: 0, sum: 0 },
      );
    },
    async stop() {
      await provider.shutdown();
      metrics.disable();
    },
  };
}

/** Registers in-memory metrics for a describe block (before the app boots). */
export function captureMetrics() {
  let current: ReturnType<typeof inMemoryMetrics>;
  beforeAll(() => {
    current = inMemoryMetrics();
  });
  afterAll(() => current.stop());
  return {
    sum: (name: string, attributes?: Attrs) => current.sum(name, attributes),
    gauge: (name: string, attributes?: Attrs) =>
      current.gauge(name, attributes),
    histogram: (name: string, attributes?: Attrs) =>
      current.histogram(name, attributes),
  };
}

let tracing:
  { exporter: InMemorySpanExporter; provider: TracerProvider } | undefined;

/**
 * In-memory tracing with async context, registered once per test process:
 * tracers the app creates at import time keep pointing at it (re-registering
 * would orphan them). `stop()` only clears what was recorded.
 */
export function inMemoryTracing() {
  if (!tracing) {
    const exporter = new InMemorySpanExporter();
    const provider = new TracerProvider({
      spanProcessors: [new SimpleSpanProcessor({ exporter })],
    });
    context.setGlobalContextManager(
      new AsyncLocalStorageContextManager().enable(),
    );
    trace.setGlobalTracerProvider(provider);
    tracing = { exporter, provider };
  }
  const { exporter, provider } = tracing;
  exporter.reset();
  return {
    /** Finished spans (exporting is asynchronous, so this flushes first). */
    async spans() {
      await provider.forceFlush();
      return exporter.getFinishedSpans();
    },
    reset: () => exporter.reset(),
    async stop() {
      exporter.reset();
    },
  };
}
