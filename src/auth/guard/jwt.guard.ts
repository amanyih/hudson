import {
  CanActivate,
  ExecutionContext,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { IS_PUBLIC_KEY } from '../decorator/public.decorator';
import { Reflector } from '@nestjs/core';
import { AuthService } from '../auth.service';
import { Request } from 'express';

@Injectable()
export class JwtGuard implements CanActivate {
  constructor(
    private reflector: Reflector,
    private authService: AuthService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    let isPublic = this.reflector.get<boolean>(
      IS_PUBLIC_KEY,
      context.getHandler(),
    );

    if (isPublic === undefined) {
      isPublic = this.reflector.get<boolean>(IS_PUBLIC_KEY, context.getClass());
    }

    const request = context.switchToHttp().getRequest<Request>();
    const token = this.extractToken(request);

    if (isPublic) {
      // Public routes still recognise a signed-in caller when they can.
      if (token) {
        request.user = await this.authService
          .verifyBetterAuthToken(token)
          .catch(() => undefined);
      }
      return true;
    }

    if (!token) {
      throw new UnauthorizedException('Missing authentication token');
    }

    request.user = await this.authService.verifyBetterAuthToken(token);
    return true;
  }

  private extractToken(request: Request): string | null {
    const authHeader = request.headers.authorization;

    if (authHeader?.startsWith('Bearer ')) {
      return authHeader.slice('Bearer '.length);
    }

    return null;
  }
}
