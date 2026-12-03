import {
  Inject,
  Injectable,
  Logger,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma } from '@prisma/client';
import { errors as joseErrors, jwtVerify, JWTPayload } from 'jose';
import { PrismaService } from '../prisma/prisma.service';
import { AuthConfig, Config } from '../shared/types/config.type';
import { UserSelect } from '../user/dto/user.response.dto';
import { generateUsername } from '../user/username';
import { ProgressService } from '../progress/progress.service';
import { NotificationService } from '../notification/notification.service';
import { telemetry } from '../telemetry/metrics';
import { JWKS, JwksResolver } from './jwks.provider';

type BetterAuthPayload = JWTPayload & {
  email?: string;
  name?: string;
  picture?: string;
  image?: string;
  emailVerified?: boolean;
  /** Better Auth two-factor plugin: an authenticator app is required. */
  twoFactorEnabled?: boolean;
  /** Better Auth anonymous session: a guest racing from a link. */
  isAnonymous?: boolean;
  /** Guest claims only (see verifyGuestClaim). */
  purpose?: string;
  claimGuest?: string;
};

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);

  constructor(
    private prisma: PrismaService,
    private configService: ConfigService,
    @Inject(JWKS) private jwks: JwksResolver | null,
    private progress: ProgressService,
    private notifications: NotificationService,
  ) {}

  /** Just verified: award the Verified badge (and its XP) right away. */
  private async onVerified(userId: string) {
    try {
      const badges = await this.progress.refresh(userId);
      if (badges.length) this.notifications.ping([userId]);
    } catch (error) {
      this.logger.warn(
        { err: error, userId },
        'Awarding verified badge failed',
      );
    }
  }

  /**
   * Verifies a Better Auth JWT (issued by tmcqueen) and returns the matching
   * Hudson user, provisioning one on first sight. Any verification failure is
   * reported as 401 rather than leaking as a 500.
   */
  /**
   * A one-off token the web server signs when a guest signs up or signs in:
   * it names the account (sub) and the guest it replaces. Only the web
   * server can sign it, so holding one proves both identities.
   */
  async verifyGuestClaim(token: string) {
    const payload = await this.verifyPayload(token);
    if (
      payload.purpose !== 'claim-guest' ||
      typeof payload.claimGuest !== 'string' ||
      !payload.claimGuest
    ) {
      throw new UnauthorizedException('Not a guest claim');
    }
    const user = await this.findOrProvisionApplicationUser(payload);
    return { user, guestSubject: payload.claimGuest };
  }

  async verifyBetterAuthToken(token: string) {
    return this.findOrProvisionApplicationUser(await this.verifyPayload(token));
  }

  private async verifyPayload(token: string): Promise<BetterAuthPayload> {
    const { issuer, audience } = this.configService.get<AuthConfig>(
      Config.AUTH,
    ).jwt;

    if (!this.jwks) {
      this.logger.error('BETTER_AUTH_JWKS_URL is not configured');
      throw new UnauthorizedException('Authentication is not configured');
    }

    let payload: BetterAuthPayload;
    try {
      const verified = await jwtVerify(token, this.jwks, { issuer, audience });
      payload = verified.payload as BetterAuthPayload;
    } catch (error) {
      if (!(error instanceof joseErrors.JOSEError)) {
        // Network failure fetching the JWKS, etc.
        telemetry.jwksFailed();
        this.logger.warn(
          { err: error },
          'Token verification failed (signing keys unreachable?)',
        );
      }
      throw new UnauthorizedException(
        'Invalid or expired authentication token',
      );
    }

    if (!payload.sub) {
      throw new UnauthorizedException(
        'Authentication token is missing subject',
      );
    }

    return payload;
  }

  private async findOrProvisionApplicationUser(payload: BetterAuthPayload) {
    const subject = payload.sub;

    const existing = await this.prisma.user.findUnique({
      where: { betterAuthSubject: subject },
      select: UserSelect,
    });
    if (existing) {
      // Mirror what Better Auth knows: a verified email, two-factor on/off.
      const data: Prisma.UserUpdateInput = {};
      if (payload.emailVerified === true && !existing.verified) {
        data.verified = true;
      }
      if (
        typeof payload.twoFactorEnabled === 'boolean' &&
        payload.twoFactorEnabled !== existing.twoFactor
      ) {
        data.twoFactor = payload.twoFactorEnabled;
      }
      if (!Object.keys(data).length) return existing;
      const updated = await this.prisma.user.update({
        where: { id: existing.id },
        data,
        select: UserSelect,
      });
      // Badges for verifying or turning on two-factor, right away.
      if (data.verified || data.twoFactor) await this.onVerified(updated.id);
      return updated;
    }

    // Concurrent first requests race on betterAuthSubject; a generated
    // username can also collide. Retry, and let the loser read the winner.
    for (let attempt = 0; ; attempt++) {
      try {
        const created = await this.provision(payload);
        // Badges for an account that arrives verified or with two-factor.
        if ((created.verified || created.twoFactor) && !created.isGuest) {
          await this.onVerified(created.id);
        }
        return created;
      } catch (error) {
        if (
          !(error instanceof Prisma.PrismaClientKnownRequestError) ||
          error.code !== 'P2002'
        ) {
          throw error;
        }
        const user = await this.prisma.user.findUnique({
          where: { betterAuthSubject: subject },
          select: UserSelect,
        });
        if (user) return user;
        if (attempt >= 2) throw error;
      }
    }
  }

  private provision(payload: BetterAuthPayload) {
    const subject = payload.sub;
    const email = payload.email || `${subject}@better-auth.local`;
    const avatar = payload.picture || payload.image || '';
    const emailVerified = payload.emailVerified === true;
    const isGuest = payload.isAnonymous === true;

    return this.prisma.$transaction(async tx => {
      // Only adopt a pre-existing account by email when Better Auth has
      // verified that the caller owns the address.
      if (emailVerified) {
        const existingByEmail = await tx.user.findUnique({
          where: { email },
          select: { id: true, betterAuthSubject: true },
        });

        if (existingByEmail && !existingByEmail.betterAuthSubject) {
          return tx.user.update({
            where: { id: existingByEmail.id },
            data: { betterAuthSubject: subject, verified: true },
            select: UserSelect,
          });
        }
      }

      // Random, Reddit-style: never derived from the email (or name).
      const username = await generateUsername(tx);
      // Without a name, show the handle rather than anything from the email.
      const displayName = payload.name?.trim() || username;
      return tx.user.create({
        data: {
          email,
          username,
          betterAuthSubject: subject,
          verified: emailVerified,
          twoFactor: payload.twoFactorEnabled === true,
          isGuest,
          provider: 'better-auth',
          UserData: { create: { displayName, avatar } },
          Config: { create: {} },
        },
        select: UserSelect,
      });
    });
  }
}
