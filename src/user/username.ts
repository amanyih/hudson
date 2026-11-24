import { randomInt } from 'node:crypto';
import { Prisma, PrismaClient } from '@prisma/client';

/** Handles: 5–20 lowercase letters, numbers or underscores. */
export const USERNAME_PATTERN = /^[a-z0-9_]{5,20}$/;
export const USERNAME_RULE =
  'Usernames are 5–20 lowercase letters, numbers or underscores';

/** Words a user can't take as their handle. */
const RESERVED = new Set([
  'admin',
  'administrator',
  'mcqueen',
  'moderator',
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

/*
 * Reddit-style handles: adjective_noun_1234. Nothing about the person
 * (name, email) goes into them, so a handle never reveals an address.
 * Words are at most 6 letters, so even the 6-digit fallback fits 20.
 */
const ADJECTIVES = [
  'agile', 'amber', 'bold', 'brave', 'brisk', 'bright', 'calm', 'clever',
  'cosmic', 'crisp', 'daring', 'deft', 'eager', 'early', 'easy', 'epic',
  'fast', 'fierce', 'fleet', 'fluent', 'frosty', 'gentle', 'glad', 'golden',
  'grand', 'happy', 'hasty', 'honest', 'humble', 'jolly', 'keen', 'kind',
  'lively', 'lucky', 'lunar', 'mellow', 'merry', 'mighty', 'modest', 'neat',
  'nimble', 'noble', 'polar', 'proud', 'quick', 'quiet', 'rapid', 'ready',
  'royal', 'rustic', 'shiny', 'silent', 'silver', 'sleek', 'smooth', 'snappy',
  'solar', 'speedy', 'steady', 'stellar', 'sunny', 'swift', 'tidy', 'turbo',
  'vivid', 'warm', 'wild', 'wise', 'witty', 'zesty',
].filter(w => w.length <= 6);

const NOUNS = [
  'badger', 'beacon', 'bison', 'canyon', 'comet', 'condor', 'cougar', 'coyote',
  'crane', 'dingo', 'dolphin', 'eagle', 'ember', 'falcon', 'ferret', 'finch',
  'fox', 'gazelle', 'gecko', 'glider', 'heron', 'hornet', 'husky', 'ibis',
  'jaguar', 'kestrel', 'koala', 'lemur', 'lynx', 'magpie', 'marlin', 'meteor',
  'mustang', 'narwhal', 'ocelot', 'orca', 'osprey', 'otter', 'panda', 'pebble',
  'pigeon', 'piston', 'puffin', 'quasar', 'raven', 'rocket', 'sparrow', 'spark',
  'stoat', 'swift', 'tiger', 'toucan', 'turbo', 'walrus', 'weasel', 'whale',
  'wombat', 'yak', 'zebra', 'zephyr',
].filter(w => w.length <= 6);

const pick = (words: string[]) => words[randomInt(words.length)];

/** A random handle, e.g. `brave_otter_4821` (always 5–20 characters). */
export function randomUsername(digits = 4) {
  const min = 10 ** (digits - 1);
  return `${pick(ADJECTIVES)}_${pick(NOUNS)}_${randomInt(min, min * 10)}`;
}

type Db = Pick<PrismaClient, 'user'> | Prisma.TransactionClient;

/**
 * A free random handle. Uniqueness is still enforced by the DB index, so
 * callers retry on P2002.
 */
export async function generateUsername(db: Db) {
  const candidates = Array.from({ length: 8 }, () => randomUsername());
  const taken = new Set(
    (
      await db.user.findMany({
        where: { username: { in: candidates } },
        select: { username: true },
      })
    ).map(u => u.username),
  );
  return candidates.find(c => !taken.has(c)) ?? randomUsername(6);
}
