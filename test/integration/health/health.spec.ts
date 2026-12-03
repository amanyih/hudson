import { afterEach, describe, expect, it, vi } from 'vitest';
import { JwksProbe } from '../../../src/health/jwks-probe';
import { setUpApp } from '../../support/app';

const keys = { up: true };
const withKeys = {
  override: (b: any) =>
    b.overrideProvider(JwksProbe).useValue({ isUp: async () => keys.up }),
};

describe('Health probes', () => {
  const app = setUpApp(withKeys);

  afterEach(() => {
    keys.up = true;
    vi.restoreAllMocks();
  });

  describe('GET /api/health/live', () => {
    it('answers without signing in', async () => {
      const res = await app().http().get('/api/health/live').expect(200);
      expect(res.body.data).toEqual({ status: 'ok' });
    });

    it('stays up while the database is down (restarting would not help)', async () => {
      const query = vi
        .spyOn(app().prisma, '$queryRaw')
        .mockRejectedValue(new Error('connection refused'));
      await app().http().get('/api/health/live').expect(200);
      expect(query).not.toHaveBeenCalled();
    });
  });

  describe('GET /api/health/ready', () => {
    it('reports each dependency', async () => {
      const res = await app().http().get('/api/health/ready').expect(200);
      expect(res.body.data).toEqual({
        status: 'ok',
        checks: { database: 'up', signingKeys: 'up' },
      });
    });

    it('fails with 503 while the database is unreachable', async () => {
      vi.spyOn(app().prisma, '$queryRaw').mockRejectedValue(
        new Error('connection refused'),
      );
      const res = await app().http().get('/api/health/ready').expect(503);
      expect(res.body).toMatchObject({
        success: false,
        message: 'Database unavailable',
        requestId: res.headers['x-request-id'],
      });
    });

    it('stays ready but reports it when the signing keys are unreachable', async () => {
      keys.up = false;
      const res = await app().http().get('/api/health/ready').expect(200);
      expect(res.body.data.checks).toEqual({
        database: 'up',
        signingKeys: 'down',
      });
    });

    it('is never rate limited', async () => {
      const probes = Array.from({ length: 20 }, () =>
        app().http().get('/api/health/ready'),
      );
      for (const res of await Promise.all(probes)) expect(res.status).toBe(200);
    });
  });

  describe('GET /api/health', () => {
    it('is kept for older probes and behaves like ready', async () => {
      const res = await app().http().get('/api/health').expect(200);
      expect(res.body.data.checks.database).toBe('up');
    });
  });
});
