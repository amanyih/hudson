import { Provider } from '@nestjs/common';

/**
 * How long public answers that are the same for everyone (leaderboards, the
 * landing page's numbers) may be reused, in ms. PUBLIC_CACHE_MS, default
 * 30 s; 0 turns the caching off. Tests override the provider.
 */
export const PUBLIC_CACHE_MS = Symbol('PUBLIC_CACHE_MS');

export const DEFAULT_PUBLIC_CACHE_MS = 30_000;

export const publicCacheMsProvider: Provider = {
  provide: PUBLIC_CACHE_MS,
  useFactory: () => {
    const raw = process.env.PUBLIC_CACHE_MS;
    return raw === undefined || raw === ''
      ? DEFAULT_PUBLIC_CACHE_MS
      : Number(raw);
  },
};

type Entry<V> = { expires: number; value: Promise<V> };

/**
 * A small in-memory cache for values that are expensive to compute and fine
 * to serve a little stale.
 *
 * - Callers asking for the same key while it loads share that one load, so a
 *   busy moment runs the query once, not once per request.
 * - A load that fails isn't kept: the next caller tries again.
 * - At most `maxEntries` keys are kept; the least recently used goes first,
 *   so unusual query strings can't grow it without limit.
 * - A TTL of 0 or less turns it off (every call loads).
 *
 * Hudson runs as a single instance (see DEPLOYMENT.md), so in-process memory
 * is the right place for it.
 */
export class TtlCache<V> {
  private readonly entries = new Map<string, Entry<V>>();

  constructor(
    private readonly ttlMs: number,
    private readonly maxEntries = 500,
    private readonly now: () => number = Date.now,
  ) {}

  get(key: string, load: () => Promise<V>): Promise<V> {
    if (!(this.ttlMs > 0)) return load();

    const now = this.now();
    const hit = this.entries.get(key);
    if (hit && hit.expires > now) {
      // Most recently used goes to the back of the eviction order.
      this.entries.delete(key);
      this.entries.set(key, hit);
      return hit.value;
    }

    const value = load();
    const entry: Entry<V> = { expires: now + this.ttlMs, value };
    this.entries.delete(key);
    this.entries.set(key, entry);
    value.catch(() => {
      if (this.entries.get(key) === entry) this.entries.delete(key);
    });
    while (this.entries.size > this.maxEntries) {
      this.entries.delete(this.entries.keys().next().value);
    }
    return value;
  }

  /** Forgets everything (the next call for any key loads). */
  clear() {
    this.entries.clear();
  }

  get size() {
    return this.entries.size;
  }
}
