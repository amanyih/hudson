import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
} from '@nestjs/common';
import { Observable } from 'rxjs';

export class OwnershipGuard implements CanActivate {
  canActivate(
    context: ExecutionContext,
  ): boolean | Promise<boolean> | Observable<boolean> {
    const request = context.switchToHttp().getRequest();
    const authenticatedUserId = request.user?.id;
    const requestedUserId = request.params?.userId ?? request.params?.id;

    if (authenticatedUserId && requestedUserId === authenticatedUserId) {
      return true;
    }

    throw new ForbiddenException('You can only access your own resource');
  }
}
