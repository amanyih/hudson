import {
  BadRequestException,
  Injectable,
  Req,
  UnauthorizedException,
} from '@nestjs/common';
import { AuthDto, AuthResponseDto } from './dto';
import { PrismaService } from '../prisma/prisma.service';
import * as argon2 from 'argon2';
import { ErrorMessages } from '../shared/error-messages';
import { UserService } from '../user/user.service';
import { JwtService } from '@nestjs/jwt';
import { JwtToken } from './dto/jwt.token';
import { ConfigService } from '@nestjs/config';
import { AuthConfig, Config } from '../shared/types/config.type';
import { GoogleProfile } from './strategy/google.profile.type';
import { Response } from 'express';
import { createRemoteJWKSet, jwtVerify, JWTPayload } from 'jose';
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
  private jwks?: ReturnType<typeof createRemoteJWKSet>;

  constructor(
    private prisma: PrismaService,
    private userService: UserService,
    private jwtService: JwtService,
    private configService: ConfigService,
  ) {}

  async signup(signupDto: AuthDto): Promise<AuthResponseDto> {
    const user = await this.userService.findByEmail(signupDto.email);

    if (user) {
      throw new BadRequestException(ErrorMessages.USER_ALREADY_EXISTS);
    }

    const hash = await argon2.hash(signupDto.password);

    const newUser = await this.userService.create({
      email: signupDto.email,
      password: hash,
    });

    return {
      message: 'User created successfully',
      userId: newUser.id,
    };
  }

  async login(loginDto: AuthDto, res: Response): Promise<AuthResponseDto> {
    const user = await this.prisma.user.findUnique({
      where: {
        email: loginDto.email,
      },
    });

    if (!user) {
      throw new BadRequestException(ErrorMessages.INVALID_CREDENTIALS);
    }

    if (!user.passwordHash) {
      throw new BadRequestException(ErrorMessages.INVALID_CREDENTIALS);
    }

    const valid = await argon2.verify(user.passwordHash, loginDto.password);

    if (!valid) {
      throw new BadRequestException(ErrorMessages.INVALID_CREDENTIALS);
    }

    const token = await this.signToken(user.email, user.id);

    res.cookie('access_token', token.access_token, {
      httpOnly: true,
      secure: true,
      sameSite: 'none',
    });

    return {
      message: 'Login successful',
      userId: user.id,
    };
  }

  async signToken(email: string, id: string): Promise<JwtToken> {
    const payload = { email, sub: id };

    return {
      access_token: await this.jwtService.signAsync(
        payload,
        this.configService.get<AuthConfig>(Config.AUTH).jwt,
      ),
      expires_in: this.configService.get<AuthConfig>(Config.AUTH).jwt.expiresIn,
    };
  }

  async verifyBetterAuthToken(token: string) {
    const authConfig = this.configService.get<AuthConfig>(Config.AUTH);
    const { jwksUrl, issuer, audience } = authConfig.jwt;

    if (!jwksUrl) {
      throw new UnauthorizedException('Better Auth JWKS URL is not configured');
    }

    if (!this.jwks) {
      this.jwks = createRemoteJWKSet(new URL(jwksUrl));
    }

    const verified = await jwtVerify(token, this.jwks, {
      issuer,
      audience,
    });
    const payload = verified.payload as BetterAuthPayload;

    if (!payload.sub) {
      throw new UnauthorizedException(
        'Authentication token is missing subject',
      );
    }

    return this.findOrProvisionApplicationUser(payload);
  }

  private async findOrProvisionApplicationUser(payload: BetterAuthPayload) {
    const subject = payload.sub;
    const email = payload.email || `${subject}@better-auth.local`;
    const displayName = payload.name || email.split('@')[0];
    const avatar = payload.picture || payload.image || '';

    return this.prisma.$transaction(async tx => {
      const existingBySubject = await tx.user.findUnique({
        where: { betterAuthSubject: subject },
        select: UserSelect,
      });

      if (existingBySubject) {
        return existingBySubject;
      }

      const existingByEmail = await tx.user.findUnique({
        where: { email },
        select: UserSelect,
      });

      if (existingByEmail) {
        return tx.user.update({
          where: { id: existingByEmail.id },
          data: { betterAuthSubject: subject, verified: true },
          select: UserSelect,
        });
      }

      return tx.user.create({
        data: {
          email,
          betterAuthSubject: subject,
          verified: payload.emailVerified ?? true,
          provider: 'better-auth',
          UserData: {
            create: {
              displayName,
              avatar,
            },
          },
          Config: {
            create: {},
          },
        },
        select: UserSelect,
      });
    });
  }

  async googleLogin(@Req() req, res: Response): Promise<AuthResponseDto> {
    const user: GoogleProfile = req.user;

    const newUser = await this.userService.createUserFromGoogle(user);

    const token = await this.signToken(newUser.email, newUser.id);

    res.cookie('access_token', token.access_token, {
      httpOnly: true,
      secure: true,
      sameSite: 'none',
    });

    return {
      message: 'Login successful',
      userId: newUser.id,
    };
  }
}
