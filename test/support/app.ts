/**
 * The API under test: booted once per test file (Nest takes a while to
 * start), with an empty database before every test.
 *
 *   describe('Results', () => {
 *     const app = setUpApp();
 *     it('...', async () => { const user = await createUser(app()); ... });
 *   });
 */
import { INestApplication } from '@nestjs/common';
import { afterAll, beforeAll, beforeEach } from 'vitest';
import { Test, TestingModuleBuilder } from '@nestjs/testing';
import { AddressInfo } from 'node:net';
import { io, Socket } from 'socket.io-client';
import request from 'supertest';
import { AppModule } from '../../src/app.module';
import { configureApp } from '../../src/app.setup';
import { JWKS } from '../../src/auth/jwks.provider';
import { PrismaService } from '../../src/prisma/prisma.service';
import { signingKeys } from './auth';

export type TestApp = {
  nest: INestApplication;
  prisma: PrismaService;
  /** Base URL (for sockets). */
  url: string;
  http: () => ReturnType<typeof request>;
  /** A socket on a namespace (default: races), signed in with `token`. */
  socket: (token: string, namespace?: string) => Promise<Socket>;
  /** Any provider from the app (services, for service-level tests). */
  get: <T>(type: new (...args: any[]) => T) => T;
};

type Options = {
  /** Replace providers (mocks): `b => b.overrideProvider(X).useValue(y)`. */
  override?: (builder: TestingModuleBuilder) => TestingModuleBuilder;
};

/** Tables the seed fills; everything else is emptied before each test. */
const SEEDED = new Set(['Badge', '_prisma_migrations']);

/**
 * Empties the tables. The last test's disconnecting sockets can still be
 * reading race state on the server; if Postgres picks this TRUNCATE as the
 * victim of the resulting deadlock, try again.
 */
async function reset(prisma: PrismaService, tables: string[], attempts = 5) {
  for (let attempt = 1; ; attempt++) {
    try {
      await prisma.$executeRawUnsafe(
        `TRUNCATE ${tables.map(t => `"${t}"`).join(', ')} CASCADE`,
      );
      return;
    } catch (error) {
      const deadlock = String((error as Error).message).includes('40P01');
      if (!deadlock || attempt === attempts) throw error;
      await new Promise(resolve => setTimeout(resolve, 50 * attempt));
    }
  }
}

export function setUpApp(options: Options = {}): () => TestApp {
  let app: TestApp | undefined;
  let tables: string[] = [];
  const sockets: Socket[] = [];

  beforeAll(async () => {
    const { jwks } = await signingKeys();
    let builder = Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(JWKS)
      .useValue(jwks);
    if (options.override) builder = options.override(builder);
    const moduleRef = await builder.compile();
    const nest = moduleRef.createNestApplication();
    configureApp(nest);
    await nest.listen(0);
    const { port } = nest.getHttpServer().address() as AddressInfo;
    const url = `http://127.0.0.1:${port}`;
    const prisma = nest.get(PrismaService);
    const rows = await prisma.$queryRawUnsafe<{ tablename: string }[]>(
      `SELECT tablename FROM pg_tables WHERE schemaname = 'public'`,
    );
    tables = rows.map(r => r.tablename).filter(t => !SEEDED.has(t));

    app = {
      nest,
      prisma,
      url,
      http: () => request(nest.getHttpServer()),
      get: type => nest.get(type, { strict: false }),
      socket(token, namespace = '/race') {
        return new Promise((resolve, reject) => {
          const socket = io(`${url}${namespace}`, {
            transports: ['websocket'],
            auth: { token },
            reconnection: false,
            forceNew: true,
          });
          sockets.push(socket);
          socket.once('connect', () => resolve(socket));
          socket.once('connect_error', reject);
        });
      },
    };
  });

  beforeEach(async () => {
    sockets.splice(0).forEach(s => s.disconnect());
    if (!app) return;
    await reset(app.prisma, tables);
  });

  afterAll(async () => {
    sockets.splice(0).forEach(s => s.disconnect());
    await app?.nest.close();
  });

  return () => {
    if (!app) throw new Error('setUpApp() must run inside a describe block');
    return app;
  };
}
