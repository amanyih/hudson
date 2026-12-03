import { createServer, Server } from 'node:http';
import { AddressInfo } from 'node:net';
import { ConfigService } from '@nestjs/config';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { JwksProbe } from '../../../src/health/jwks-probe';
import { Config } from '../../../src/shared/types/config.type';

/** A stand-in for the site's /api/auth/jwks with a switchable answer. */
let reply: { status: number; body: unknown };
let hits = 0;
let server: Server;
let base: string;

beforeAll(async () => {
  server = createServer((_req, res) => {
    hits++;
    res.writeHead(reply.status, { 'content-type': 'application/json' });
    res.end(JSON.stringify(reply.body));
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => new Promise(resolve => server.close(resolve)));
beforeEach(() => {
  hits = 0;
  reply = { status: 200, body: { keys: [{ kty: 'OKP', kid: 'k1' }] } };
});

const probeFor = (jwksUrl: string | undefined) =>
  new JwksProbe({
    get: (key: string) =>
      key === Config.AUTH ? { jwt: { jwksUrl } } : undefined,
  } as unknown as ConfigService);

describe('JwksProbe', () => {
  it('is up when the site serves at least one key', async () => {
    expect(await probeFor(`${base}/jwks`).isUp()).toBe(true);
  });

  it('is down when the key set is empty', async () => {
    reply = { status: 200, body: { keys: [] } };
    expect(await probeFor(`${base}/jwks`).isUp()).toBe(false);
  });

  it('is down when the site errors', async () => {
    reply = { status: 500, body: { message: 'boom' } };
    expect(await probeFor(`${base}/jwks`).isUp()).toBe(false);
  });

  it('is down when nothing answers', async () => {
    expect(await probeFor('http://127.0.0.1:1/jwks').isUp()).toBe(false);
  });

  it('is down when no key URL is configured', async () => {
    expect(await probeFor(undefined).isUp()).toBe(false);
  });

  it('asks the site at most every 30 seconds', async () => {
    const probe = probeFor(`${base}/jwks`);
    expect(await probe.isUp(0)).toBe(true);
    reply = { status: 500, body: {} };
    expect(await probe.isUp(29_999)).toBe(true);
    expect(hits).toBe(1);
    expect(await probe.isUp(30_000)).toBe(false);
    expect(hits).toBe(2);
  });
});
