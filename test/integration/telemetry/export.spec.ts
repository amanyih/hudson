/**
 * The real entry point (src/main.ts, telemetry loaded first) in its own
 * process, exporting to a fake collector: what a deployment would see.
 */
import { ChildProcess, spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { createServer } from 'node:net';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { PROCESS_DATABASE } from '../../setup/database';
import { tokenFor } from '../../factories/user';
import { signingKeys } from '../../support/auth';
import { startOtlpReceiver } from '../../support/otlp-receiver';
import { pause } from '../../support/socket';

async function freePort() {
  const server = createServer();
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as { port: number };
  await new Promise(resolve => server.close(resolve));
  return port;
}

async function eventually<T>(check: () => T, timeoutMs = 10_000): Promise<T> {
  const until = Date.now() + timeoutMs;
  for (;;) {
    try {
      return check();
    } catch (error) {
      if (Date.now() > until) throw error;
      await pause(100);
    }
  }
}

describe('Telemetry export (real process)', { timeout: 60_000 }, () => {
  let collector: Awaited<ReturnType<typeof startOtlpReceiver>>;
  let api: ChildProcess;
  let base: string;
  let output = '';
  let exited: Promise<number | null>;

  beforeAll(async () => {
    collector = await startOtlpReceiver((await signingKeys()).published);
    const port = await freePort();
    base = `http://127.0.0.1:${port}`;
    api = spawn(process.execPath, ['-r', 'ts-node/register', 'src/main.ts'], {
      env: {
        ...process.env,
        PORT: String(port),
        // Its own database: this worker's next test files reset theirs.
        DATABASE_URL: `${inject('postgresUrl')}/${PROCESS_DATABASE}?schema=public`,
        LOG_LEVEL: 'info',
        GIT_SHA: 'test-sha',
        BETTER_AUTH_JWKS_URL: `${collector.url}/jwks`,
        OTEL_EXPORTER_OTLP_ENDPOINT: collector.url,
        OTEL_EXPORTER_OTLP_PROTOCOL: 'http/json',
        OTEL_BSP_SCHEDULE_DELAY: '100',
        OTEL_BLRP_SCHEDULE_DELAY: '100',
        OTEL_METRIC_EXPORT_INTERVAL: '500',
        TS_NODE_TRANSPILE_ONLY: 'true',
        TS_NODE_SWC: 'true',
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    api.stdout!.on('data', d => (output += d));
    api.stderr!.on('data', d => (output += d));
    exited = new Promise(resolve => api.once('exit', code => resolve(code)));
    await waitUntilUp();
  }, 60_000);

  afterAll(async () => {
    if (api.exitCode === null) api.kill('SIGKILL');
    await collector.close();
  });

  async function waitUntilUp() {
    for (let i = 0; i < 450; i++) {
      const res = await fetch(`${base}/api/health/live`).catch(() => null);
      if (res?.ok) return;
      if (api.exitCode !== null) throw new Error(`API exited:\n${output}`);
      await pause(100);
    }
    throw new Error(`API did not start:\n${output}`);
  }

  const traceId = randomBytes(16).toString('hex');
  const parentId = randomBytes(8).toString('hex');
  let requestId = '';

  it('continues the caller trace through the request and its queries', async () => {
    const { auth } = await tokenFor();
    const res = await fetch(`${base}/api/user/me`, {
      headers: { ...auth, traceparent: `00-${traceId}-${parentId}-01` },
    });
    expect(res.status).toBe(200);
    requestId = res.headers.get('x-request-id')!;

    const server = await eventually(() => {
      const span = collector.spans.find(
        s => s.traceId === traceId && s.parentSpanId === parentId,
      );
      if (!span) throw new Error('no server span yet');
      return span;
    });
    expect(server.name).toBe('GET /api/user/me');
    expect(server.attributes).toMatchObject({
      'http.route': '/api/user/me',
      'http.response.status_code': 200,
    });

    const inTrace = collector.spans.filter(s => s.traceId === traceId);
    expect(inTrace.map(s => s.name)).toEqual(
      expect.arrayContaining([
        'UserController.me',
        expect.stringMatching(/^prisma User\./),
      ]),
    );
  });

  it('names the service and the build', () => {
    expect(collector.spans[0].resource).toMatchObject({
      'service.name': 'hudson',
      'service.version': 'test-sha',
      'deployment.environment.name': 'test',
    });
  });

  it("ships the request's log lines tied to its trace", async () => {
    const access = await eventually(() => {
      const line = collector.logs.find(
        l =>
          l.traceId === traceId &&
          String(l.body).startsWith('GET /api/user/me 200'),
      );
      if (!line) throw new Error('no access line yet');
      return line;
    });
    expect(access.severityText).toBe('INFO');
    expect(access.attributes).toMatchObject({ requestId });
    expect(JSON.stringify(collector.logs)).not.toContain('Bearer');
  });

  it('leaves health probes out of traces', async () => {
    const before = collector.spans.length;
    await fetch(`${base}/api/health/ready`);
    await pause(500);
    expect(
      collector.spans.slice(before).filter(s => s.name.includes('/api/health')),
    ).toEqual([]);
  });

  it('exports request, runtime and game metrics', async () => {
    const names = await eventually(() => {
      const found = new Set(collector.metrics.map(m => m.name));
      for (const name of [
        'http.server.request.duration',
        'nodejs.eventloop.delay.p99',
        'hudson.races',
        'hudson.sockets.connected',
      ]) {
        if (!found.has(name)) throw new Error(`no ${name} yet`);
      }
      return found;
    });
    expect(names.size).toBeGreaterThan(4);
    const http = collector.metrics.find(
      m => m.name === 'http.server.request.duration',
    )!;
    expect(http.points.map(p => p.attributes['http.route'])).toContain(
      '/api/user/me',
    );
  });

  it('flushes and exits cleanly on SIGTERM', async () => {
    const lines = collector.logs.length;
    api.kill('SIGTERM');
    const code = await Promise.race([exited, pause(15_000).then(() => 'hung')]);
    expect(code).not.toBe('hung');
    // Nest re-raises the signal once its shutdown hooks are done.
    expect([0, null, 143]).toContain(code);
    expect(collector.logs.length).toBeGreaterThanOrEqual(lines);
  });
});
