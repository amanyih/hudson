import { afterEach, describe, expect, it, vi } from 'vitest';
import { Prisma } from '@prisma/client';
import { setUpApp } from '../../support/app';
import { createUser } from '../../factories/user';
import { practiceResult } from '../../fixtures/practice-result';
import { captureMetrics } from '../../support/telemetry';

/** What Prisma throws when every pooled connection stayed busy. */
const poolBusy = () =>
  new Prisma.PrismaClientKnownRequestError(
    'Transaction API error: Unable to start a transaction in the given time.',
    { code: 'P2028', clientVersion: 'test' },
  );

/**
 * Under a burst, a save can find no free database connection. The
 * transaction then never started, so it's tried again instead of failing.
 */
describe('Saving while the database pool is busy', () => {
  const metrics = captureMetrics();
  const app = setUpApp();
  afterEach(() => vi.restoreAllMocks());

  /** The next `times` transactions find the pool busy; later ones run. */
  function busyFor(times: number) {
    const prisma = app().prisma;
    const real = prisma.$transaction.bind(prisma);
    let left = times;
    return vi.spyOn(prisma, '$transaction').mockImplementation(((
      ...args: unknown[]
    ) => {
      if (left-- > 0) return Promise.reject(poolBusy());
      return (real as (...a: unknown[]) => unknown)(...args);
    }) as never);
  }

  it('saves the result once and counts one save', async () => {
    const user = await createUser(app());
    const before = await metrics.sum('hudson.result.saved', {
      kind: 'free',
      guest: false,
    });
    const transactions = busyFor(1);

    const res = await app()
      .http()
      .post('/api/result')
      .set(user.auth)
      .send(practiceResult({ wpm: 70 }))
      .expect(201);

    expect(res.body.data.wpm).toBe(70);
    expect(transactions).toHaveBeenCalledTimes(2);
    expect(
      await app().prisma.result.count({ where: { userId: user.id } }),
    ).toBe(1);
    expect(
      (await metrics.sum('hudson.result.saved', {
        kind: 'free',
        guest: false,
      })) - before,
    ).toBe(1);
  });

  it('answers with an error when the pool stays busy, and saves nothing', async () => {
    const user = await createUser(app());
    busyFor(10);

    await app()
      .http()
      .post('/api/result')
      .set(user.auth)
      .send(practiceResult({ wpm: 70 }))
      .expect(500);

    vi.restoreAllMocks();
    expect(
      await app().prisma.result.count({ where: { userId: user.id } }),
    ).toBe(0);
  });

  it('still seats you in a quick race', async () => {
    const user = await createUser(app());
    const transactions = busyFor(1);

    const res = await app()
      .http()
      .post('/api/race/quick')
      .set(user.auth)
      .send({})
      .expect(201);

    expect(res.body.data.quick).toBe(true);
    expect(transactions).toHaveBeenCalledTimes(2);
  });
});
