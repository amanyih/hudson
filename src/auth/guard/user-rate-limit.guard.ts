import {
  CanActivate,
  ExecutionContext,
  Injectable,
  SetMetadata,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ThrottlerException } from '@nestjs/throttler';

type Limit = {
  /** Bucket name, so limits on different routes don't share counts. */
  name: string;
  /** Env var that overrides `perMinute` (read per request). */
  env: string;
  perMinute: number;
};

const LIMIT_KEY = 'userRateLimit';
const WINDOW_MS = 60_000;

/**
 * Limits a route per signed-in user (the global ThrottlerGuard runs before
 * authentication, so it can only count by IP, and a classroom behind one
 * address shouldn't share a single small budget).
 *
 *   @UseGuards(UserRateLimitGuard)
 *   @UserRateLimit({ name: 'results', env: 'RESULT_RATE_LIMIT_PER_MINUTE', perMinute: 20 })
 */
export const UserRateLimit = (limit: Limit) => SetMetadata(LIMIT_KEY, limit);

@Injectable()
export class UserRateLimitGuard implements CanActivate {
  /** bucket:user → request times within the window, oldest first. */
  private hits = new Map<string, number[]>();
  private sweptAt = 0;

  constructor(private reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const limit = this.reflector.get<Limit | undefined>(
      LIMIT_KEY,
      context.getHandler(),
    );
    if (!limit) return true;
    const req = context
      .switchToHttp()
      .getRequest<{ user?: { id: string }; ip?: string }>();
    const who = req.user?.id ?? `ip:${req.ip ?? 'unknown'}`;
    const max = Number(process.env[limit.env]) || limit.perMinute;

    const now = Date.now();
    this.sweep(now);
    const key = `${limit.name}:${who}`;
    const recent = (this.hits.get(key) ?? []).filter(t => now - t < WINDOW_MS);
    if (recent.length >= max) {
      this.hits.set(key, recent);
      throw new ThrottlerException('Too many results, slow down a little');
    }
    recent.push(now);
    this.hits.set(key, recent);
    return true;
  }

  /** Drop idle users now and then so the map doesn't grow forever. */
  private sweep(now: number) {
    if (now - this.sweptAt < WINDOW_MS) return;
    this.sweptAt = now;
    for (const [key, times] of this.hits) {
      if (!times.length || now - times[times.length - 1] >= WINDOW_MS) {
        this.hits.delete(key);
      }
    }
  }
}
