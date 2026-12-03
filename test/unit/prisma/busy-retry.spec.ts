import { describe, expect, it, vi } from 'vitest';
import { Prisma } from '@prisma/client';
import { isPoolBusy, retryWhenBusy } from '../../../src/prisma/busy-retry';

const prismaError = (code: string, message: string) =>
  new Prisma.PrismaClientKnownRequestError(message, {
    code,
    clientVersion: 'test',
  });

/** What Prisma throws when no pooled connection came free in time. */
const poolBusy = () =>
  prismaError(
    'P2028',
    'Transaction API error: Unable to start a transaction in the given time.',
  );

describe('isPoolBusy', () => {
  it('is true only for a transaction that never started', () => {
    expect(isPoolBusy(poolBusy())).toBe(true);
    // Same code, but the transaction ran (and may have done work) first.
    expect(
      isPoolBusy(
        prismaError('P2028', 'Transaction already closed: timeout exceeded.'),
      ),
    ).toBe(false);
    expect(isPoolBusy(prismaError('P2002', 'Unique constraint failed'))).toBe(
      false,
    );
    expect(isPoolBusy(new Error('Unable to start a transaction'))).toBe(false);
    expect(isPoolBusy(undefined)).toBe(false);
  });
});

describe('retryWhenBusy', () => {
  const noWait = () =>
    vi.fn<(ms: number) => Promise<void>>(async () => undefined);

  it('returns the first success without waiting', async () => {
    const sleep = noWait();
    await expect(retryWhenBusy(async () => 'saved', { sleep })).resolves.toBe(
      'saved',
    );
    expect(sleep).not.toHaveBeenCalled();
  });

  it('tries again while the pool is busy, waiting longer each time', async () => {
    const sleep = noWait();
    const transaction = vi
      .fn()
      .mockRejectedValueOnce(poolBusy())
      .mockRejectedValueOnce(poolBusy())
      .mockResolvedValueOnce('saved');

    await expect(
      retryWhenBusy(transaction, { attempts: 3, delayMs: 100, sleep }),
    ).resolves.toBe('saved');
    expect(transaction).toHaveBeenCalledTimes(3);
    // Jittered between half and 1.5× of 100 ms, then of 200 ms.
    const [first, second] = sleep.mock.calls.map(([ms]) => ms);
    expect(first).toBeGreaterThanOrEqual(50);
    expect(first).toBeLessThan(150);
    expect(second).toBeGreaterThanOrEqual(100);
    expect(second).toBeLessThan(300);
  });

  it('gives up after the last try with the busy error', async () => {
    const transaction = vi.fn().mockRejectedValue(poolBusy());
    await expect(
      retryWhenBusy(transaction, { attempts: 3, sleep: noWait() }),
    ).rejects.toThrow('Unable to start a transaction');
    expect(transaction).toHaveBeenCalledTimes(3);
  });

  it('never repeats a transaction that failed for another reason', async () => {
    const conflict = prismaError('P2002', 'Unique constraint failed');
    const transaction = vi.fn().mockRejectedValue(conflict);
    await expect(retryWhenBusy(transaction, { sleep: noWait() })).rejects.toBe(
      conflict,
    );
    expect(transaction).toHaveBeenCalledTimes(1);
  });
});
