import { randomInt } from 'node:crypto';
import { Prisma, PrismaClient } from '@prisma/client';

export const USERNAME_PATTERN = /^[a-z0-9_]{3,20}$/;

/** Words a user can't take as their handle. */
const RESERVED = new Set([
  'admin',
  'administrator',
  'api',
  'mcqueen',
  'me',
  'moderator',
  'null',
  'root',
  'settings',
  'support',
  'system',
  'undefined',
]);

export function normalizeUsername(value: string) {
  return value.trim().replace(/^@/, '').toLowerCase();
}

export function isValidUsername(value: string) {
  return USERNAME_PATTERN.test(value) && !RESERVED.has(value);
}

/** Turns a display name or email local part into a handle-shaped slug. */
export function slugify(value: string) {
  const slug = value
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9_]+/g, '_')
    .replace(/^_+/, '')
    .slice(0, 15) // leaves room for a `_1234` suffix
    .replace(/_+$/, '');
  return slug.length >= 3 && !RESERVED.has(slug) ? slug : '';
}

type Db = Pick<PrismaClient, 'user'> | Prisma.TransactionClient;

/**
 * Finds a free username derived from the given names, falling back to
 * `racer_1234`. Uniqueness is still enforced by the DB index, so callers
 * retry on P2002.
 */
export async function generateUsername(db: Db, ...sources: string[]) {
  const base = sources.map(slugify).find(Boolean) || 'racer';
  const candidates = [
    base,
    ...Array.from({ length: 6 }, () => `${base}_${randomInt(1000, 10000)}`),
  ];
  const taken = new Set(
    (
      await db.user.findMany({
        where: { username: { in: candidates } },
        select: { username: true },
      })
    ).map(u => u.username),
  );
  return (
    candidates.find(c => !taken.has(c)) ??
    `${base}_${randomInt(100000, 1000000)}`
  );
}
