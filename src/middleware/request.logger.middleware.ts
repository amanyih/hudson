import { Injectable, NestMiddleware, Logger } from '@nestjs/common';
import { Request, Response, NextFunction } from 'express';

@Injectable()
export class RequestLoggerMiddleware implements NestMiddleware {
  private readonly logger = new Logger(RequestLoggerMiddleware.name);

  use(req: Request, res: Response, next: NextFunction) {
    const { method, originalUrl, body } = req;
    const formattedBody = JSON.stringify(this.redact(body), null, 2);
    const date = new Date().toLocaleString();
    this.logger.log(
      `\n ${method}: ${originalUrl} - ${date} \n Body: ${formattedBody}`,
    );
    next();
  }

  private redact(value: unknown) {
    if (!value || typeof value !== 'object') {
      return value;
    }

    const sensitive = new Set([
      'password',
      'passwordHash',
      'token',
      'accessToken',
      'refreshToken',
      'authorization',
    ]);

    return Object.fromEntries(
      Object.entries(value).map(([key, entry]) => [
        key,
        sensitive.has(key) ? '[REDACTED]' : entry,
      ]),
    );
  }
}
