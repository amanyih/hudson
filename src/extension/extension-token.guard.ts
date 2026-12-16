import {
  CanActivate,
  ExecutionContext,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { Request } from 'express';
import { ExtensionService } from './extension.service';

export type ExtensionRequest = Request & {
  extension?: NonNullable<Awaited<ReturnType<ExtensionService['resolve']>>>;
};

/** Routes the extension calls with its own token (Authorization: Bearer kx_…). */
@Injectable()
export class ExtensionTokenGuard implements CanActivate {
  constructor(private readonly extension: ExtensionService) {}

  async canActivate(context: ExecutionContext) {
    const request = context.switchToHttp().getRequest<ExtensionRequest>();
    const [scheme, token] = request.headers.authorization?.split(' ') ?? [];
    const link =
      scheme === 'Bearer' ? await this.extension.resolve(token) : null;
    if (!link) {
      throw new UnauthorizedException('This browser is not linked any more');
    }
    request.extension = link;
    return true;
  }
}
