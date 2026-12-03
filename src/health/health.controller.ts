import { Controller, Get, ServiceUnavailableException } from '@nestjs/common';
import { SkipThrottle } from '@nestjs/throttler';
import { Public } from '../auth/decorator/public.decorator';
import { PrismaService } from '../prisma/prisma.service';
import { JwksProbe } from './jwks-probe';

type Check = 'up' | 'down';

/**
 * Probes for containers, load balancers and uptime checks.
 *
 * - `live`: the process is serving; restart it if this fails.
 * - `ready`: it can do useful work; route traffic only while this passes.
 *   Only the database decides this. The site's signing keys are reported
 *   but don't fail it: they are shared by every instance, so taking them
 *   all out of rotation would also stop the parts that need no sign-in.
 */
@Public()
@SkipThrottle()
@Controller('health')
export class HealthController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly jwks: JwksProbe,
  ) {}

  @Get('live')
  live() {
    return { status: 'ok' };
  }

  @Get('ready')
  async ready() {
    const [database, signingKeys] = await Promise.all([
      this.database(),
      this.jwks.isUp().then((up): Check => (up ? 'up' : 'down')),
    ]);
    if (database === 'down') {
      throw new ServiceUnavailableException('Database unavailable');
    }
    return { status: 'ok', checks: { database, signingKeys } };
  }

  /** Older probes; same as `ready`. */
  @Get()
  check() {
    return this.ready();
  }

  private async database(): Promise<Check> {
    try {
      await this.prisma.$queryRaw`SELECT 1`;
      return 'up';
    } catch {
      return 'down';
    }
  }
}
