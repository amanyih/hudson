import { randomUUID } from 'node:crypto';
import { bearer, sign } from '../support/auth';
import type { TestApp } from '../support/app';

export type TestUser = {
  /** Better Auth subject (the JWT `sub`). */
  sub: string;
  email: string;
  name: string;
  token: string;
  /** `Authorization` header for supertest's `.set()`. */
  auth: { Authorization: string };
  /** Hudson's own user id. */
  id: string;
  username: string;
};

export type UserOptions = {
  name?: string;
  email?: string;
  sub?: string;
  /** Email verified (default true): only verified users rank. */
  verified?: boolean;
  twoFactor?: boolean;
  /** A guest (Better Auth anonymous) account. */
  guest?: boolean;
  /** Pick a username instead of the generated one. */
  username?: string;
};

/** A token as Better Auth would issue it, without provisioning the user. */
export async function tokenFor(options: UserOptions = {}) {
  const sub = options.sub ?? randomUUID();
  const name = options.name ?? `Racer ${sub.slice(0, 4)}`;
  const email = options.email ?? `${sub}@example.test`;
  const token = await sign({
    sub,
    email,
    name,
    emailVerified: options.verified ?? true,
    ...(options.twoFactor !== undefined
      ? { twoFactorEnabled: options.twoFactor }
      : {}),
    ...(options.guest ? { isAnonymous: true } : {}),
  });
  return { sub, email, name, token, auth: bearer(token) };
}

/** A signed-in user, provisioned the way the site does it (first /user/me). */
export async function createUser(
  app: TestApp,
  options: UserOptions = {},
): Promise<TestUser> {
  const issued = await tokenFor(options);
  const me = await app.http().get('/api/user/me').set(issued.auth).expect(200);
  let username: string = me.body.data.username;
  if (options.username) {
    await setUsername(app, issued, options.username);
    username = options.username;
  }
  return { ...issued, id: me.body.data.id, username };
}

export async function createUsers(app: TestApp, names: string[]) {
  const users: TestUser[] = [];
  for (const name of names) users.push(await createUser(app, { name }));
  return users;
}

export function setUsername(
  app: TestApp,
  user: { auth: { Authorization: string } },
  username: string,
) {
  return app
    .http()
    .patch('/api/user/me/username')
    .set(user.auth)
    .send({ username })
    .expect(200);
}

/** The user's row, as stored. */
export function storedUser(app: TestApp, user: TestUser) {
  return app.prisma.user.findUniqueOrThrow({ where: { id: user.id } });
}

/** Keys of the badges a user has earned. */
export async function earnedBadges(app: TestApp, user: { id: string }) {
  const rows = await app.prisma.userAchievement.findMany({
    where: { userId: user.id },
    select: { Badge: { select: { key: true } } },
  });
  return rows.map(r => r.Badge.key).sort();
}

/** The user's XP. */
export async function xpOf(app: TestApp, user: { id: string }) {
  const data = await app.prisma.userData.findUniqueOrThrow({
    where: { userId: user.id },
    select: { xp: true },
  });
  return data.xp;
}
