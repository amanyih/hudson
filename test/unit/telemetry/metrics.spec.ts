import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { telemetry } from '../../../src/telemetry/metrics';
import { inMemoryMetrics } from '../../support/telemetry';

describe('telemetry (metrics)', () => {
  let m: ReturnType<typeof inMemoryMetrics>;
  beforeEach(() => {
    m = inMemoryMetrics();
  });
  afterEach(() => m.stop());

  it('counts race starts and finishes by kind, with durations', async () => {
    telemetry.raceStarted('quick');
    telemetry.raceStarted('custom');
    telemetry.raceStarted('custom');
    telemetry.raceFinished('custom', 42);
    expect(await m.sum('hudson.race.started', { kind: 'quick' })).toBe(1);
    expect(await m.sum('hudson.race.started', { kind: 'custom' })).toBe(2);
    expect(await m.sum('hudson.race.finished', { kind: 'custom' })).toBe(1);
    expect(
      await m.histogram('hudson.race.duration', { kind: 'custom' }),
    ).toEqual({
      count: 1,
      sum: 42,
    });
  });

  it('counts refused race finishes', async () => {
    telemetry.raceFinishRejected('implausible');
    expect(
      await m.sum('hudson.race.finish.rejected', { reason: 'implausible' }),
    ).toBe(1);
  });

  it('counts saved, refused and flagged practice results', async () => {
    telemetry.resultSaved('free', false);
    telemetry.resultSaved('daily', true);
    telemetry.resultRejected('test ran longer than its clock');
    telemetry.resultFlagged('mechanical rhythm');
    expect(
      await m.sum('hudson.result.saved', { kind: 'free', guest: false }),
    ).toBe(1);
    expect(
      await m.sum('hudson.result.saved', { kind: 'daily', guest: true }),
    ).toBe(1);
    expect(
      await m.sum('hudson.result.rejected', {
        reason: 'test ran longer than its clock',
      }),
    ).toBe(1);
    expect(
      await m.sum('hudson.result.flagged', { reason: 'mechanical rhythm' }),
    ).toBe(1);
  });

  it('counts refused sockets and signing-key failures', async () => {
    telemetry.socketRejected('/race', 'invalid-token');
    telemetry.jwksFailed();
    telemetry.jwksFailed();
    expect(
      await m.sum('hudson.socket.rejected', {
        namespace: '/race',
        reason: 'invalid-token',
      }),
    ).toBe(1);
    expect(await m.sum('hudson.auth.jwks.failed')).toBe(2);
  });

  it('samples open sockets per namespace until told to stop', async () => {
    let open = 3;
    const stop = telemetry.observeSockets('/race', () => open);
    telemetry.observeSockets('/notifications', () => 7);
    expect(
      await m.gauge('hudson.sockets.connected', { namespace: '/race' }),
    ).toBe(3);
    open = 5;
    expect(
      await m.gauge('hudson.sockets.connected', { namespace: '/race' }),
    ).toBe(5);
    expect(
      await m.gauge('hudson.sockets.connected', {
        namespace: '/notifications',
      }),
    ).toBe(7);
    stop();
    open = 9;
    expect(
      await m.gauge('hudson.sockets.connected', { namespace: '/race' }),
    ).not.toBe(9);
  });

  it('samples open races by status', async () => {
    telemetry.observeRaces(async () => ({ WAITING: 2, RUNNING: 1 }));
    expect(await m.gauge('hudson.races', { status: 'WAITING' })).toBe(2);
    expect(await m.gauge('hudson.races', { status: 'RUNNING' })).toBe(1);
  });

  it('follows a newly registered meter provider', async () => {
    telemetry.raceStarted('quick');
    await m.stop();
    m = inMemoryMetrics();
    telemetry.raceStarted('quick');
    expect(await m.sum('hudson.race.started', { kind: 'quick' })).toBe(1);
  });

  it('does nothing (and fails nothing) when telemetry is off', async () => {
    await m.stop();
    expect(() => {
      telemetry.raceStarted('quick');
      telemetry.observeSockets('/race', () => 1)();
    }).not.toThrow();
    m = inMemoryMetrics();
  });
});
