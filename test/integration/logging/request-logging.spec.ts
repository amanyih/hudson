import { describe, expect, it, vi } from 'vitest';
import { ConfigurationService } from '../../../src/configuration/configuration.service';
import { createUser } from '../../factories/user';
import { setUpApp } from '../../support/app';
import { captureLogs, LEVEL } from '../../support/logs';

const UUID = /^[0-9a-f-]{36}$/;

describe('Request ids and logs', () => {
  const logs = captureLogs();
  const app = setUpApp({ override: logs.override });

  describe('request ids', () => {
    it("reuses the caller's id so browser errors and logs line up", async () => {
      const res = await app()
        .http()
        .get('/api/health/live')
        .set('x-request-id', 'browser-123')
        .expect(200);
      expect(res.headers['x-request-id']).toBe('browser-123');
    });

    it('makes one up when the caller sends none or an unsafe one', async () => {
      const none = await app().http().get('/api/health/live');
      expect(none.headers['x-request-id']).toMatch(UUID);
      const unsafe = await app()
        .http()
        .get('/api/health/live')
        .set('x-request-id', 'x'.repeat(100));
      expect(unsafe.headers['x-request-id']).toMatch(UUID);
    });

    it('lets the site read it across origins', async () => {
      const res = await app()
        .http()
        .get('/api/health/live')
        .set('Origin', 'http://localhost:3000');
      expect(res.headers['access-control-expose-headers']).toContain(
        'x-request-id',
      );
    });

    it('quotes it in error responses', async () => {
      const res = await app().http().get('/api/no-such-route').expect(404);
      expect(res.body.requestId).toBe(res.headers['x-request-id']);
    });

    it('tags even requests the body parser rejects', async () => {
      const user = await createUser(app());
      const res = await app()
        .http()
        .patch('/api/configuration/me')
        .set(user.auth)
        .set('content-type', 'application/json')
        .send('{"broken":')
        .expect(400);
      expect(res.headers['x-request-id']).toMatch(UUID);
      expect(res.body.requestId).toBe(res.headers['x-request-id']);
    });
  });

  describe('access log', () => {
    it('writes one line per request with method, path, status, time and user', async () => {
      const user = await createUser(app());
      const res = await app()
        .http()
        .get('/api/configuration/me')
        .set(user.auth)
        .expect(200);
      await logs.settle();

      const id = res.headers['x-request-id'];
      const lines = logs.lines.filter(l => l.requestId === id && l.res);
      expect(lines).toHaveLength(1);
      expect(lines[0]).toMatchObject({
        level: LEVEL.info,
        req: { method: 'GET', url: '/api/configuration/me' },
        res: { statusCode: 200 },
        userId: user.id,
        msg: expect.stringMatching(/^GET \/api\/configuration\/me 200 \d+ms$/),
      });
      expect(lines[0].responseTime).toEqual(expect.any(Number));
    });

    it('never writes tokens, cookies or emails', async () => {
      const user = await createUser(app());
      await app()
        .http()
        .get('/api/configuration/me')
        .set(user.auth)
        .set('Cookie', 'session=secret-cookie')
        .expect(200);
      await logs.settle();
      const text = logs.text();
      expect(text).not.toContain(user.token);
      expect(text).not.toContain('secret-cookie');
      expect(text).not.toContain(user.email);
    });

    it('leaves out health probes', async () => {
      const res = await app().http().get('/api/health/ready').expect(200);
      await logs.settle();
      expect(logs.access(res.headers['x-request-id'])).toBeUndefined();
    });
  });

  describe('failures', () => {
    it('logs a server error once, with its stack and the request id', async () => {
      const user = await createUser(app());
      vi.spyOn(
        app().get(ConfigurationService),
        'findMine',
      ).mockRejectedValueOnce(new Error('disk on fire'));
      const res = await app()
        .http()
        .get('/api/configuration/me')
        .set(user.auth)
        .expect(500);
      await logs.settle();

      const id = res.headers['x-request-id'];
      const errors = logs.lines.filter(l => l.level >= LEVEL.error);
      expect(errors).toHaveLength(1);
      expect(errors[0]).toMatchObject({
        requestId: id,
        context: 'HTTP',
        msg: 'GET /api/configuration/me 500',
        err: {
          message: 'disk on fire',
          stack: expect.stringContaining('Error'),
        },
      });
      // The access line still records the request, at info.
      expect(logs.access(id)).toMatchObject({
        level: LEVEL.info,
        res: { statusCode: 500 },
      });
      expect(res.body.message).toBe('Internal server error');
    });

    it('warns about rejected sign-ins', async () => {
      const res = await app()
        .http()
        .get('/api/configuration/me')
        .set('Authorization', 'Bearer not-a-jwt')
        .expect(401);
      await logs.settle();
      expect(
        logs
          .forRequest(res.headers['x-request-id'])
          .find(l => l.context === 'HTTP'),
      ).toMatchObject({
        level: LEVEL.warn,
        msg: 'GET /api/configuration/me 401',
      });
    });

    it('logs ordinary client mistakes only at debug', async () => {
      const user = await createUser(app());
      const res = await app()
        .http()
        .patch('/api/configuration/me')
        .set(user.auth)
        .send({ notAField: true })
        .expect(400);
      await logs.settle();
      expect(
        logs
          .forRequest(res.headers['x-request-id'])
          .find(l => l.context === 'HTTP'),
      ).toMatchObject({ level: LEVEL.debug });
    });
  });
});
