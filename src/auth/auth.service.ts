import { Injectable, Logger, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma } from '@prisma/client';
import {
  createRemoteJWKSet,
  errors as joseErrors,
  jwtVerify,
  JWTPayload,
} from 'jose';
import { PrismaService } from '../prisma/prisma.service';
import { AuthConfig, Config } from '../shared/types/config.type';
import { UserSelect } from '../user/dto/user.response.dto';

type BetterAuthPayload = JWTPayload & {
  email?: string;
  name?: string;
  picture?: string;
  image?: string;
  emailVerified?: boolean;
};

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);
  private jwks?: ReturnType<typeof createRemoteJWKSet>;

  constructor(
    private prisma: PrismaService,
    private configService: ConfigService,
  ) {}

  /**
   * Verifies a Better Auth JWT (issued by tmcqueen) and returns the matching
   * Hudson user, provisioning one on first sight. Any verification failure is
   * reported as 401 rather than leaking as a 500.
   */
  async verifyBetterAuthToken(token: string) {
    const { jwksUrl, issuer, audience } = this.configService.get<AuthConfig>(
      Config.AUTH,
    ).jwt;

    if (!jwksUrl) {
      this.logger.error('BETTER_AUTH_JWKS_URL is not configured');
      throw new UnauthorizedException('Authentication is not configured');
    }

    if (!this.jwks) {
      this.jwks = createRemoteJWKSet(new URL(jwksUrl));
    }

    let payload: BetterAuthPayload;
    try {
      const verified = await jwtVerify(token, this.jwks, { issuer, audience });
      payload = verified.payload as BetterAuthPayload;
    } catch (error) {
      if (!(error instanceof joseErrors.JOSEError)) {
        // Network failure fetching the JWKS, etc.
        this.logger.warn(`Token verification failed: ${String(error)}`);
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

    return this.findOrProvisionApplicationUser(payload);
  }

  private async findOrProvisionApplicationUser(payload: BetterAuthPayload) {
    const subject = payload.sub;

    const existing = await this.prisma.user.findUnique({
      where: { betterAuthSubject: subject },
      select: UserSelect,
    });
    if (existing) {
      if (payload.emailVerified === true && !existing.verified) {
        return this.prisma.user.update({
          where: { id: existing.id },
          data: { verified: true },
          select: UserSelect,
        });
      }
      return existing;
    }

    try {
      return await this.provision(payload);
    } catch (error) {
      // Concurrent first requests for the same user race on the unique
      // constraint; the loser just reads what the winner created.
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        const user = await this.prisma.user.findUnique({
          where: { betterAuthSubject: subject },
          select: UserSelect,
        });
        if (user) {
          return user;
        }
      }
      throw error;
    }
  }

  private provision(payload: BetterAuthPayload) {
    const subject = payload.sub;
    const email = payload.email || `${subject}@better-auth.local`;
    const displayName = payload.name || email.split('@')[0];
    const avatar = payload.picture || payload.image || '';
    const emailVerified = payload.emailVerified === true;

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

      return tx.user.create({
        data: {
          email,
          betterAuthSubject: subject,
          verified: emailVerified,
          provider: 'better-auth',
          UserData: { create: { displayName, avatar } },
          Config: { create: {} },
        },
        select: UserSelect,
      });
    });
  }
}
