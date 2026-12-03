import { afterEach, describe, expect, it, vi } from 'vitest';
import { ConfigurationService } from '../../../src/configuration/configuration.service';
import { RaceService } from '../../../src/race/race.service';
import { errorReporter } from '../../../src/telemetry/errors';
import { createLobby } from '../../factories/race';
import { createUser } from '../../factories/user';
import { setUpApp } from '../../support/app';
import { emit, pause } from '../../support/socket';

async function eventually(check: () => void, timeoutMs = 3_000) {
  const until = Date.now() + timeoutMs;
  for (;;) {
    try {
      return check();
    } catch (error) {
      if (Date.now() > until) throw error;
      await pause(25);
    }
  }
}

describe('Error reports', () => {
  const app = setUpApp();
  afterEach(() => vi.restoreAllMocks());

  const watchReports = () =>
    vi.spyOn(errorReporter, 'capture').mockReturnValue(undefined);

  it('reports a failed request with its id and the user', async () => {
    const report = watchReports();
    const user = await createUser(app());
    const boom = new Error('disk on fire');
    vi.spyOn(app().get(ConfigurationService), 'findMine').mockRejectedValueOnce(
      boom,
    );
    const res = await app()
      .http()
      .get('/api/configuration/me')
      .set(user.auth)
      .expect(500);
    expect(report).toHaveBeenCalledTimes(1);
    expect(report).toHaveBeenCalledWith(boom, {
      source: 'http',
      requestId: res.headers['x-request-id'],
      userId: user.id,
    });
  });

  it('does not report client mistakes', async () => {
    const report = watchReports();
    const user = await createUser(app());
    await app()
      .http()
      .patch('/api/configuration/me')
      .set(user.auth)
      .send({ notAField: true })
      .expect(400);
    await app().http().get('/api/configuration/me').expect(401);
    expect(report).not.toHaveBeenCalled();
  });

  it('reports a crashed socket handler, telling the racer only that it failed', async () => {
    const report = watchReports();
    const { host, hostSocket, race } = await createLobby(app());
    const boom = new Error('lost the race state');
    vi.spyOn(app().get(RaceService), 'start').mockRejectedValueOnce(boom);
    const ack = await emit(hostSocket, 'race:start', { raceId: race.id });
    expect(ack).toEqual({ ok: false, error: 'Something went wrong' });
    expect(report).toHaveBeenCalledWith(boom, {
      source: 'socket',
      userId: host.id,
    });
  });

  it('reports a race timer that failed, with the race', async () => {
    const report = watchReports();
    const { hostSocket, race } = await createLobby(app());
    const boom = new Error('could not open the race');
    // The countdown timer calls begin() when it runs out.
    vi.spyOn(app().get(RaceService) as any, 'begin').mockRejectedValueOnce(
      boom,
    );
    const ack = await emit(hostSocket, 'race:start', { raceId: race.id });
    expect(ack.ok).toBe(true);
    await eventually(() =>
      expect(report).toHaveBeenCalledWith(boom, {
        source: 'race-timer',
        raceId: race.id,
      }),
    );
  });
});
