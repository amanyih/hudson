import { describe, expect, it, vi } from 'vitest';
import { TtlCache } from '../../../src/shared/cache/ttl-cache';

/** A cache on a clock the test moves by hand. */
function cache(ttlMs = 1_000, maxEntries = 500) {
  const clock = { now: 0 };
  return {
    clock,
    cache: new TtlCache<string>(ttlMs, maxEntries, () => clock.now),
  };
}

const deferred = () => {
  let resolve!: (v: string) => void;
  let reject!: (e: Error) => void;
  const promise = new Promise<string>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
};

describe('TtlCache', () => {
  it('reuses a value until it is older than the TTL', async () => {
    const { clock, cache: c } = cache(1_000);
    const load = vi
      .fn()
      .mockResolvedValueOnce('first')
      .mockResolvedValueOnce('second');

    expect(await c.get('k', load)).toBe('first');
    clock.now = 999;
    expect(await c.get('k', load)).toBe('first');
    clock.now = 1_000;
    expect(await c.get('k', load)).toBe('second');
    expect(load).toHaveBeenCalledTimes(2);
  });

  it('keeps each key apart', async () => {
    const { cache: c } = cache();
    expect(await c.get('a', async () => 'A')).toBe('A');
    expect(await c.get('b', async () => 'B')).toBe('B');
    expect(await c.get('a', async () => 'other')).toBe('A');
  });

  it('runs one load for callers asking while it is in flight', async () => {
    const { cache: c } = cache();
    const pending = deferred();
    const load = vi.fn(() => pending.promise);

    const answers = Promise.all([
      c.get('k', load),
      c.get('k', load),
      c.get('k', load),
    ]);
    pending.resolve('shared');

    expect(await answers).toEqual(['shared', 'shared', 'shared']);
    expect(load).toHaveBeenCalledTimes(1);
  });

  it("doesn't keep a failed load: the next caller tries again", async () => {
    const { cache: c } = cache();
    const failing = deferred();
    const first = c.get('k', () => failing.promise);
    // Someone else asked while it was failing: they share the failure.
    const second = c.get('k', async () => 'unused');
    failing.reject(new Error('database down'));

    await expect(first).rejects.toThrow('database down');
    await expect(second).rejects.toThrow('database down');
    expect(c.size).toBe(0);
    expect(await c.get('k', async () => 'recovered')).toBe('recovered');
  });

  it('drops the least recently used key beyond its size', async () => {
    const { cache: c } = cache(1_000, 2);
    await c.get('a', async () => 'A');
    await c.get('b', async () => 'B');
    await c.get('a', async () => 'unused'); // a is now the most recent
    await c.get('c', async () => 'C'); // b goes

    expect(c.size).toBe(2);
    expect(await c.get('a', async () => 'reloaded')).toBe('A');
    expect(await c.get('b', async () => 'reloaded')).toBe('reloaded');
  });

  it('is off with a TTL of 0: every call loads', async () => {
    const { cache: c } = cache(0);
    const load = vi.fn().mockResolvedValue('fresh');
    await c.get('k', load);
    await c.get('k', load);
    expect(load).toHaveBeenCalledTimes(2);
    expect(c.size).toBe(0);
  });

  it('forgets everything on clear', async () => {
    const { cache: c } = cache();
    await c.get('k', async () => 'old');
    c.clear();
    expect(await c.get('k', async () => 'new')).toBe('new');
  });
});
