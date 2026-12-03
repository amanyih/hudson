import exec from 'k6/execution';
import { SharedArray } from 'k6/data';
import { sleep } from 'k6';

/** Where Hudson listens (the load stack's container by default). */
export const BASE_URL = (__ENV.BASE_URL ?? 'http://localhost:5100').replace(
  /\/$/,
  '',
);
export const API = `${BASE_URL}/api`;
export const SOCKET_URL = `${BASE_URL.replace(/^http/, 'ws')}/socket.io/?EIO=4&transport=websocket`;

/** Tokens from load/mint-tokens.mjs, shared read-only by every VU. */
const tokens = new SharedArray('tokens', () => {
  try {
    return JSON.parse(open(import.meta.resolve('../.run/tokens.json')));
  } catch {
    throw new Error(
      'No tokens: run `node load/mint-tokens.mjs` (load/run.sh does it for you).',
    );
  }
});

export const tokenCount = () => tokens.length;

/** The n-th load user's token (0-based). */
export function tokenAt(n: number): string {
  if (n >= tokens.length) {
    throw new Error(
      `Need more than ${tokens.length} tokens: node load/mint-tokens.mjs --users ${n + 1}`,
    );
  }
  return tokens[n];
}

/**
 * The signed-in user this VU plays. VU ids are unique for the whole run, so
 * two concurrent VUs never share an account (and never trip each other's
 * per-user limits or quick-race seats).
 */
export function myToken(): string {
  return tokenAt(exec.vu.idInTest - 1);
}

/**
 * How long people pause, as a share of real time (1 = human pace). The smoke
 * test sets PACE=0.05 per scenario to walk every journey quickly.
 */
export const pace = () => Number(__ENV.PACE ?? 1);

/** A human pause (typing a test, reading a page), scaled by PACE. */
export const think = (seconds: number) => sleep(seconds * pace());

/** A number in [min, max). */
export const between = (min: number, max: number) =>
  min + Math.random() * (max - min);

/** Any of the items, at random. */
export const pick = <T>(items: readonly T[]): T =>
  items[Math.floor(Math.random() * items.length)];

/** Reads a positive number from the environment. */
export function envNumber(name: string, fallback: number): number {
  const raw = __ENV[name];
  if (raw === undefined || raw === '') return fallback;
  const value = Number(raw);
  if (!(value > 0)) throw new Error(`${name} must be a positive number`);
  return value;
}
