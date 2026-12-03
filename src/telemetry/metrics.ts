/**
 * Hudson's own metrics: what the game is doing, next to the HTTP, socket and
 * runtime metrics the instrumentation records. No-ops unless telemetry is on.
 *
 * Attribute values are always from a small fixed set (never ids), so the
 * number of series stays bounded.
 */
import {
  Attributes,
  Meter,
  MeterProvider,
  metrics,
  ObservableResult,
} from '@opentelemetry/api';

const RACE_SECONDS = [15, 30, 45, 60, 90, 120, 180, 300, 600, 1200];

function create(meter: Meter) {
  return {
    raceStarted: meter.createCounter('hudson.race.started', {
      description: 'Races whose countdown began',
    }),
    raceFinished: meter.createCounter('hudson.race.finished', {
      description: 'Races that ended with results',
    }),
    raceDuration: meter.createHistogram('hudson.race.duration', {
      description: 'Start to final result',
      unit: 's',
      advice: { explicitBucketBoundaries: RACE_SECONDS },
    }),
    raceFinishRejected: meter.createCounter('hudson.race.finish.rejected', {
      description: 'Race finishes refused as implausible',
    }),
    races: meter.createObservableGauge('hudson.races', {
      description: 'Open races by status',
    }),
    resultSaved: meter.createCounter('hudson.result.saved', {
      description: 'Practice results saved',
    }),
    resultRejected: meter.createCounter('hudson.result.rejected', {
      description: 'Practice results refused as implausible',
    }),
    resultFlagged: meter.createCounter('hudson.result.flagged', {
      description: 'Results kept but hidden from rankings',
    }),
    socketsConnected: meter.createObservableGauge('hudson.sockets.connected', {
      description: 'Open sockets by namespace',
    }),
    socketRejected: meter.createCounter('hudson.socket.rejected', {
      description: 'Socket connections refused at sign-in',
    }),
    jwksFailed: meter.createCounter('hudson.auth.jwks.failed', {
      description: "Token checks that couldn't reach the site's signing keys",
    }),
  };
}

type Instruments = ReturnType<typeof create>;
let current: { provider: MeterProvider; instruments: Instruments } | undefined;

/** Bound to whichever meter provider is registered (tests swap it). */
function instruments() {
  const provider = metrics.getMeterProvider();
  if (current?.provider !== provider) {
    current = { provider, instruments: create(provider.getMeter('hudson')) };
  }
  return current.instruments;
}

export type RaceKind = 'quick' | 'custom';

export const telemetry = {
  raceStarted(kind: RaceKind) {
    instruments().raceStarted.add(1, { kind });
  },
  raceFinished(kind: RaceKind, seconds: number) {
    instruments().raceFinished.add(1, { kind });
    instruments().raceDuration.record(seconds, { kind });
  },
  raceFinishRejected(reason: 'implausible') {
    instruments().raceFinishRejected.add(1, { reason });
  },
  resultSaved(kind: string, guest: boolean) {
    instruments().resultSaved.add(1, { kind, guest });
  },
  resultRejected(reason: string) {
    instruments().resultRejected.add(1, { reason });
  },
  resultFlagged(reason: string) {
    instruments().resultFlagged.add(1, { reason });
  },
  socketRejected(namespace: string, reason: string) {
    instruments().socketRejected.add(1, { namespace, reason });
  },
  jwksFailed() {
    instruments().jwksFailed.add(1);
  },

  /** Report open sockets on a namespace; returns a function to stop. */
  observeSockets(namespace: string, count: () => number) {
    return observe(instruments().socketsConnected, result =>
      result.observe(count(), { namespace }),
    );
  },

  /** Report open races by status; returns a function to stop. */
  observeRaces(counts: () => Promise<Record<string, number>>) {
    return observe(instruments().races, async result => {
      for (const [status, n] of Object.entries(await counts())) {
        result.observe(n, { status });
      }
    });
  },
};

type Observable = Instruments['races'];

function observe(
  gauge: Observable,
  callback: (result: ObservableResult<Attributes>) => void | Promise<void>,
) {
  gauge.addCallback(callback);
  return () => gauge.removeCallback(callback);
}
