import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AuthConfig, Config } from '../shared/types/config.type';

const TIMEOUT_MS = 2_000;
const CACHE_MS = 30_000;

/**
 * Can we reach the site's signing keys? Without them nobody can sign in
 * (already-cached keys keep working for a while). Answers are cached so
 * frequent probes don't hammer the site.
 */
@Injectable()
export class JwksProbe {
  private last?: { at: number; up: boolean };

  constructor(private readonly config: ConfigService) {}

  async isUp(now = Date.now()): Promise<boolean> {
    if (this.last && now - this.last.at < CACHE_MS) return this.last.up;
    const up = await this.fetch();
    this.last = { at: now, up };
    return up;
  }

  private async fetch() {
    const url = this.config.get<AuthConfig>(Config.AUTH).jwt.jwksUrl;
    if (!url) return false;
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS) });
      if (!res.ok) return false;
      const body = (await res.json()) as { keys?: unknown };
      return Array.isArray(body.keys) && body.keys.length > 0;
    } catch {
      return false;
    }
  }
}
