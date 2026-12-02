import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { randomUUID } from 'node:crypto';
import { AddressInfo } from 'node:net';
import {
  createLocalJWKSet,
  exportJWK,
  generateKeyPair,
  KeyLike,
  SignJWT,
} from 'jose';
import { io, Socket } from 'socket.io-client';
import * as request from 'supertest';
import { AppModule } from '../../src/app.module';
import { configureApp } from '../../src/app.setup';
import { JWKS } from '../../src/auth/jwks.provider';
import { PrismaService } from '../../src/prisma/prisma.service';

export type TestUser = {
  sub: string;
  email: string;
  name: string;
  token: string;
};

type UserOverrides = Partial<Omit<TestUser, 'token'>> & {
  emailVerified?: boolean;
  twoFactorEnabled?: boolean;
  isAnonymous?: boolean;
};

export type TestContext = {
  app: INestApplication;
  prisma: PrismaService;
  url: string;
  /** Mints a Better Auth-style JWT for a (new or given) user. */
  user: (overrides?: UserOverrides) => Promise<TestUser>;
  sign: (
    claims: Record<string, unknown>,
    opts?: { expired?: boolean; issuer?: string },
  ) => Promise<string>;
  http: () => ReturnType<typeof request>;
  socket: (token: string) => Promise<Socket>;
  reset: () => Promise<void>;
  close: () => Promise<void>;
};

let keys:
  | { privateKey: KeyLike; jwks: ReturnType<typeof createLocalJWKSet> }
  | undefined;

async function signingKeys() {
  if (!keys) {
    const { privateKey, publicKey } = await generateKeyPair('EdDSA');
    const jwk = { ...(await exportJWK(publicKey)), kid: 'test', alg: 'EdDSA' };
    keys = { privateKey, jwks: createLocalJWKSet({ keys: [jwk] }) };
  }
  return keys;
}

export async function createTestContext(): Promise<TestContext> {
  const { privateKey, jwks } = await signingKeys();
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(JWKS)
    .useValue(jwks)
    .compile();

  const app = moduleRef.createNestApplication();
  configureApp(app);
  await app.listen(0);
  const { port } = app.getHttpServer().address() as AddressInfo;
  const url = `http://127.0.0.1:${port}`;
  const prisma = app.get(PrismaService);
  const sockets: Socket[] = [];

  const sign: TestContext['sign'] = async (claims, opts = {}) =>
    new SignJWT(claims)
      .setProtectedHeader({ alg: 'EdDSA', kid: 'test' })
      .setIssuer(opts.issuer ?? process.env.BETTER_AUTH_JWT_ISSUER)
      .setAudience(process.env.BETTER_AUTH_JWT_AUDIENCE)
      .setIssuedAt()
      .setExpirationTime(
        opts.expired ? Math.floor(Date.now() / 1000) - 60 : '5m',
      )
      .sign(privateKey);

  return {
    app,
    prisma,
    url,
    sign,
    async user(overrides = {}) {
      const sub = overrides.sub ?? randomUUID();
      const name = overrides.name ?? `Racer ${sub.slice(0, 4)}`;
      const email = overrides.email ?? `${sub}@example.test`;
      const token = await sign({
        sub,
        email,
        name,
        emailVerified: overrides.emailVerified ?? true,
        ...(overrides.twoFactorEnabled !== undefined
          ? { twoFactorEnabled: overrides.twoFactorEnabled }
          : {}),
        ...(overrides.isAnonymous ? { isAnonymous: true } : {}),
      });
      return { sub, email, name, token };
    },
    http: () => request(app.getHttpServer()),
    socket(token) {
      return new Promise((resolve, reject) => {
        const socket = io(`${url}/race`, {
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
    async reset() {
      sockets.splice(0).forEach(s => s.disconnect());
      await prisma.$executeRawUnsafe(
        'TRUNCATE "Message", "RaceResult", "Race", "Notification", "UserAchievement", "Result", "Config", "UserData", "User", "DailyChallenge", "DailyPlay", "Feedback" CASCADE',
      );
    },
    async close() {
      sockets.splice(0).forEach(s => s.disconnect());
      await app.close();
    },
  };
}

type AckResult<T> = { ok: true; data: T } | { ok: false; error: string };

/** Emits an event and resolves with its `{ ok, data | error }` ack. */
export function emit<T = any>(
  socket: Socket,
  event: string,
  payload: unknown,
): Promise<AckResult<T>> {
  return socket.timeout(5000).emitWithAck(event, payload);
}

/** Resolves with the first event payload that satisfies the predicate. */
export function waitFor<T = any>(
  socket: Socket,
  event: string,
  predicate: (payload: T) => boolean = () => true,
  timeoutMs = 8000,
): Promise<T> {
  return new Promise((resolve, reject) => {
    const listener = (payload: T) => {
      if (!predicate(payload)) return;
      clearTimeout(timer);
      socket.off(event, listener);
      resolve(payload);
    };
    const timer = setTimeout(() => {
      socket.off(event, listener);
      reject(new Error(`Timed out waiting for ${event}`));
    }, timeoutMs);
    socket.on(event, listener);
  });
}

export const bearer = (token: string) => ({
  Authorization: `Bearer ${token}`,
});
