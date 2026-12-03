import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { errorReporter } from '../telemetry/errors';

/** Maps known Prisma request errors to HTTP semantics. */
const PRISMA_STATUS: Record<string, [HttpStatus, string]> = {
  P2002: [HttpStatus.CONFLICT, 'Resource already exists'],
  P2003: [HttpStatus.BAD_REQUEST, 'Related resource does not exist'],
  P2025: [HttpStatus.NOT_FOUND, 'Resource not found'],
};

const WARN_STATUSES = new Set<number>([
  HttpStatus.UNAUTHORIZED,
  HttpStatus.FORBIDDEN,
  HttpStatus.TOO_MANY_REQUESTS,
]);

@Catch()
export class GlobalExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger('HTTP');

  catch(exception: unknown, host: ArgumentsHost) {
    const ctx = host.switchToHttp();
    const response = ctx.getResponse();
    const request = ctx.getRequest();
    const [status, message] = this.describe(exception);
    this.log(status, exception, `${request.method} ${request.url} ${status}`);
    if (status >= 500) {
      errorReporter.capture(exception, {
        source: 'http',
        requestId: request.id,
        userId: request.user?.id,
      });
    }

    response.status(status).json({
      success: false,
      statusCode: status,
      timestamp: new Date().toISOString(),
      path: request.url,
      // Quoted by the site on error screens; finds the request in the logs.
      requestId: request.id,
      message,
    });
  }

  /**
   * Our faults once, with the stack; signs of abuse or broken sign-in as
   * warnings; ordinary client mistakes only when debugging. Lines written
   * while handling a request already carry its id.
   */
  private log(status: number, exception: unknown, message: string) {
    if (status >= 500) {
      const err =
        exception instanceof Error ? exception : new Error(String(exception));
      this.logger.error({ err }, message);
    } else if (WARN_STATUSES.has(status)) {
      this.logger.warn(message);
    } else {
      this.logger.debug(message);
    }
  }

  private describe(exception: unknown): [number, unknown] {
    if (exception instanceof HttpException) {
      const body = exception.getResponse();
      const message =
        typeof body === 'object' && body !== null && 'message' in body
          ? body['message']
          : body;
      return [exception.getStatus(), message];
    }

    if (
      exception instanceof Prisma.PrismaClientKnownRequestError &&
      PRISMA_STATUS[exception.code]
    ) {
      return PRISMA_STATUS[exception.code];
    }

    // Body parser errors (too large, malformed JSON) carry their own 4xx.
    if (isClientError(exception)) {
      return [exception.status, exception.message];
    }

    return [HttpStatus.INTERNAL_SERVER_ERROR, 'Internal server error'];
  }
}

function isClientError(
  exception: unknown,
): exception is { status: number; message: string } {
  if (typeof exception !== 'object' || exception === null) return false;
  const { status, expose } = exception as {
    status?: unknown;
    expose?: unknown;
  };
  return (
    expose === true &&
    typeof status === 'number' &&
    status >= 400 &&
    status < 500
  );
}
