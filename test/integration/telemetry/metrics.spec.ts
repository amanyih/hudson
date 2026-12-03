import { ConfigService } from '@nestjs/config';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Config, RaceConfig } from '../../../src/shared/types/config.type';
import { JWKS } from '../../../src/auth/jwks.provider';
import { createLobby, raceText, startRace } from '../../factories/race';
import { createUser, tokenFor } from '../../factories/user';
import { practiceResult } from '../../fixtures/practice-result';
import { setUpApp } from '../../support/app';
import { emit, pause, waitFor } from '../../support/socket';
import { captureMetrics } from '../../support/telemetry';

async function eventually(check: () => Promise<void>, timeoutMs = 3_000) {
  const until = Date.now() + timeoutMs;
  for (;;) {
    try {
      return await check();
    } catch (error) {
      if (Date.now() > until) throw error;
      await pause(25);
    }
  }
}

describe('Metrics', () => {
  // Before the app boots, so its gauges register with this provider.
  const metrics = captureMetrics();
  const app = setUpApp();

  /** How much a counter grew while `action` ran. */
  async function growth(
    name: string,
    attributes: Record<string, unknown>,
    action: () => Promise<unknown>,
  ) {
    const before = await metrics.sum(name, attributes);
    await action();
    return (await metrics.sum(name, attributes)) - before;
  }

  describe('practice results', () => {
    const post = (user: { auth: object }, body: object) =>
      app()
        .http()
        .post('/api/result')
        .set(user.auth as never)
        .send(body);

    it('counts saved results by kind', async () => {
      const user = await createUser(app());
      expect(
        await growth(
          'hudson.result.saved',
          { kind: 'free', guest: false },
          () => post(user, practiceResult()).expect(201),
        ),
      ).toBe(1);
    });

    it('counts guest results (shared ones) separately', async () => {
      const guest = await createUser(app(), { guest: true, verified: false });
      expect(
        await growth('hudson.result.saved', { guest: true }, () =>
          post(guest, practiceResult({ shared: true })).expect(201),
        ),
      ).toBe(1);
    });

    it('counts results kept but flagged, by reason', async () => {
      const user = await createUser(app());
      expect(
        await growth(
          'hudson.result.flagged',
          { reason: 'mechanical rhythm' },
          () =>
            post(user, practiceResult({ wpm: 80, rhythm: 'robot' })).expect(
              201,
            ),
        ),
      ).toBe(1);
    });

    it('counts refused results, by reason, and saves nothing', async () => {
      const user = await createUser(app());
      const saved = await metrics.sum('hudson.result.saved');
      expect(
        await growth('hudson.result.rejected', {}, () =>
          post(user, { ...practiceResult({ wpm: 60 }), wpm: 140 }).expect(400),
        ),
      ).toBe(1);
      expect(await metrics.sum('hudson.result.saved')).toBe(saved);
    });
  });

  describe('races', () => {
    it('reports open races by status, zeros included', async () => {
      expect(await metrics.gauge('hudson.races', { status: 'RUNNING' })).toBe(
        0,
      );
      await createLobby(app());
      await eventually(async () =>
        expect(await metrics.gauge('hudson.races', { status: 'WAITING' })).toBe(
          1,
        ),
      );
    });

    it('counts a race from start to finish, with its duration', async () => {
      const lobby = await createLobby(app());
      const started = await metrics.sum('hudson.race.started', {
        kind: 'custom',
      });
      const finished = await metrics.sum('hudson.race.finished', {
        kind: 'custom',
      });
      const durations = await metrics.histogram('hudson.race.duration', {
        kind: 'custom',
      });

      await startRace(lobby.hostSocket, lobby.guestSocket, lobby.race.id);
      expect(await metrics.sum('hudson.race.started', { kind: 'custom' })).toBe(
        started + 1,
      );

      const text = await raceText(app(), lobby.race.id);
      const over = waitFor(
        lobby.hostSocket,
        'race:state',
        s => s.status === 'FINISHED',
      );
      await pause(400); // a human pace
      for (const socket of [lobby.hostSocket, lobby.guestSocket]) {
        const ack = await emit(socket, 'race:finish', {
          raceId: lobby.race.id,
          typedText: text,
        });
        expect(ack.ok).toBe(true);
      }
      await over;

      expect(
        await metrics.sum('hudson.race.finished', { kind: 'custom' }),
      ).toBe(finished + 1);
      const after = await metrics.histogram('hudson.race.duration', {
        kind: 'custom',
      });
      expect(after.count).toBe(durations.count + 1);
      expect(after.sum - durations.sum).toBeGreaterThan(0.3);
    });

    afterEach(() => vi.restoreAllMocks());

    it('counts finishes refused as implausible', async () => {
      // Any real finish is too fast for a 1 wpm limit, however slow the run.
      const config = app().get(ConfigService);
      const real = config.get.bind(config) as (key: string) => unknown;
      vi.spyOn(config, 'get').mockImplementation(((key: string) =>
        key === Config.RACE
          ? { ...(real(key) as RaceConfig), maxWpm: 1 }
          : real(key)) as never);
      const lobby = await createLobby(app());
      await startRace(lobby.hostSocket, lobby.guestSocket, lobby.race.id);
      const text = await raceText(app(), lobby.race.id);
      const refused = await growth(
        'hudson.race.finish.rejected',
        { reason: 'implausible' },
        async () => {
          const ack = await emit(lobby.hostSocket, 'race:finish', {
            raceId: lobby.race.id,
            typedText: text,
            elapsedMs: 1,
          });
          expect(ack).toEqual({
            ok: false,
            error: 'Result rejected as implausible',
          });
        },
      );
      expect(refused).toBe(1);
    });
  });

  describe('sockets', () => {
    it('reports open sockets per namespace', async () => {
      const user = await createUser(app());
      await app().socket(user.token, '/race');
      await app().socket(user.token, '/race');
      await app().socket(user.token, '/notifications');
      await eventually(async () => {
        expect(
          await metrics.gauge('hudson.sockets.connected', {
            namespace: '/race',
          }),
        ).toBe(2);
        expect(
          await metrics.gauge('hudson.sockets.connected', {
            namespace: '/notifications',
          }),
        ).toBe(1);
      });
    });

    it('counts refused connections by reason', async () => {
      const missing = await growth(
        'hudson.socket.rejected',
        { namespace: '/race', reason: 'missing-token' },
        () => expect(app().socket('')).rejects.toThrow('Unauthorized'),
      );
      const invalid = await growth(
        'hudson.socket.rejected',
        { namespace: '/notifications', reason: 'invalid-token' },
        () =>
          expect(app().socket('forged', '/notifications')).rejects.toThrow(
            'Unauthorized',
          ),
      );
      expect([missing, invalid]).toEqual([1, 1]);
    });
  });
});

describe('Metrics when the signing keys are unreachable', () => {
  const metrics = captureMetrics();
  const app = setUpApp({
    override: b =>
      b.overrideProvider(JWKS).useValue(async () => {
        throw new Error('connect ECONNREFUSED tmcqueen:3000');
      }),
  });

  it('counts each token check that could not reach them', async () => {
    const { auth } = await tokenFor();
    await app().http().get('/api/user/me').set(auth).expect(401);
    await app().http().get('/api/user/me').set(auth).expect(401);
    expect(await metrics.sum('hudson.auth.jwks.failed')).toBe(2);
  });
});
