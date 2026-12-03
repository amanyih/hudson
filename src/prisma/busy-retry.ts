import { Prisma } from '@prisma/client';

/**
 * How long a transaction waits for a free database connection before giving
 * up (Prisma's default is 2 s). A burst of saves should queue briefly, not
 * fail.
 */
export const TRANSACTION_MAX_WAIT_MS = 5_000;

/**
 * Every pooled connection stayed busy for TRANSACTION_MAX_WAIT_MS, so the
 * transaction never started: nothing was written and running it again is
 * safe.
 */
export function isPoolBusy(error: unknown): boolean {
  return (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    error.code === 'P2028' &&
    error.message.includes('Unable to start a transaction')
  );
}

export type BusyRetryOptions = {
  /** Tries in all, including the first (default 3). */
  attempts?: number;
  /** First pause between tries; doubles each time, with jitter (default 100). */
  delayMs?: number;
  sleep?: (ms: number) => Promise<void>;
};

const pause = (ms: number) => new Promise<void>(r => setTimeout(r, ms));

/**
 * Runs `transaction`, trying again (after a short, growing pause) only when
 * it couldn't start because the pool was busy. Any other error, or a busy
 * pool on the last try, is thrown as is.
 */
export async function retryWhenBusy<T>(
  transaction: () => Promise<T>,
  { attempts = 3, delayMs = 100, sleep = pause }: BusyRetryOptions = {},
): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await transaction();
    } catch (error) {
      if (!isPoolBusy(error) || attempt >= attempts) throw error;
      const backoff = delayMs * 2 ** (attempt - 1);
      await sleep(backoff / 2 + Math.random() * backoff);
    }
  }
}
