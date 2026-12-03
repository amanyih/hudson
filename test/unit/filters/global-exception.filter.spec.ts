import {
  ArgumentsHost,
  BadRequestException,
  ForbiddenException,
  HttpException,
  HttpStatus,
  Logger,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GlobalExceptionFilter } from '../../../src/filters/global-exception.filter';
import { errorReporter } from '../../../src/telemetry/errors';

function hostFor(request: object) {
  const response = {
    statusCode: 0,
    body: undefined as any,
    status(code: number) {
      this.statusCode = code;
      return this;
    },
    json(body: unknown) {
      this.body = body;
      return this;
    },
  };
  const host = {
    switchToHttp: () => ({
      getRequest: () => request,
      getResponse: () => response,
    }),
  } as unknown as ArgumentsHost;
  return { host, response };
}

const request = {
  method: 'GET',
  url: '/api/thing',
  id: 'req-1',
  user: { id: 'user-1', email: 'a@b.test' },
};

describe('GlobalExceptionFilter', () => {
  const filter = new GlobalExceptionFilter();
  let error: ReturnType<typeof vi.spyOn>;
  let warn: ReturnType<typeof vi.spyOn>;
  let debug: ReturnType<typeof vi.spyOn>;
  let report: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    report = vi.spyOn(errorReporter, 'capture').mockReturnValue(undefined);
    error = vi.spyOn(Logger.prototype, 'error').mockImplementation(() => {});
    warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => {});
    debug = vi.spyOn(Logger.prototype, 'debug').mockImplementation(() => {});
  });
  afterEach(() => vi.restoreAllMocks());

  function handle(exception: unknown) {
    const { host, response } = hostFor(request);
    filter.catch(exception, host);
    return response;
  }

  it('answers unexpected errors with a generic 500 that quotes the request id', () => {
    const response = handle(new Error('secret detail'));
    expect(response.statusCode).toBe(500);
    expect(response.body).toMatchObject({
      success: false,
      statusCode: 500,
      path: '/api/thing',
      requestId: 'req-1',
      message: 'Internal server error',
    });
    expect(JSON.stringify(response.body)).not.toContain('secret detail');
  });

  it('logs our own failures once, as errors, with the original error', () => {
    const boom = new Error('boom');
    handle(boom);
    expect(error).toHaveBeenCalledTimes(1);
    expect(error).toHaveBeenCalledWith({ err: boom }, 'GET /api/thing 500');
    expect(warn).not.toHaveBeenCalled();
  });

  it('reports our own failures with the request id and user id', () => {
    const boom = new Error('boom');
    handle(boom);
    expect(report).toHaveBeenCalledTimes(1);
    expect(report).toHaveBeenCalledWith(boom, {
      source: 'http',
      requestId: 'req-1',
      userId: 'user-1',
    });
  });

  it.each([
    ['401', new UnauthorizedException()],
    ['404', new NotFoundException()],
    ['429', new HttpException('Too many', HttpStatus.TOO_MANY_REQUESTS)],
  ])('never reports %s client errors', (_, exception) => {
    handle(exception);
    expect(report).not.toHaveBeenCalled();
  });

  it('wraps thrown non-errors so the log still has a stack', () => {
    handle('a string');
    const [{ err }] = error.mock.calls[0] as [{ err: Error }];
    expect(err).toBeInstanceOf(Error);
    expect(err.message).toBe('a string');
    expect(err.stack).toBeDefined();
  });

  it('logs 5xx HttpExceptions as errors too', () => {
    const response = handle(
      new HttpException('Database unavailable', HttpStatus.SERVICE_UNAVAILABLE),
    );
    expect(response.statusCode).toBe(503);
    expect(error).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['401', new UnauthorizedException()],
    ['403', new ForbiddenException()],
    ['429', new HttpException('Too many', HttpStatus.TOO_MANY_REQUESTS)],
  ])('warns on %s (broken sign-in or abuse)', (_, exception) => {
    handle(exception);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(error).not.toHaveBeenCalled();
    expect(debug).not.toHaveBeenCalled();
  });

  it.each([
    ['400', new BadRequestException(['name too long'])],
    ['404', new NotFoundException()],
  ])('logs ordinary %s client mistakes only when debugging', (_, exception) => {
    handle(exception);
    expect(debug).toHaveBeenCalledTimes(1);
    expect(warn).not.toHaveBeenCalled();
    expect(error).not.toHaveBeenCalled();
  });

  it('keeps validation messages and maps known database errors', () => {
    expect(
      handle(new BadRequestException(['name too long'])).body.message,
    ).toEqual(['name too long']);
    const duplicate = new Prisma.PrismaClientKnownRequestError('dup', {
      code: 'P2002',
      clientVersion: 'test',
    });
    const response = handle(duplicate);
    expect(response.statusCode).toBe(409);
    expect(debug).toHaveBeenCalledWith('GET /api/thing 409');
  });

  it('passes body-parser rejections through as their own 4xx', () => {
    const tooLarge = Object.assign(new Error('request entity too large'), {
      status: 413,
      expose: true,
    });
    const response = handle(tooLarge);
    expect(response.statusCode).toBe(413);
    expect(response.body.message).toBe('request entity too large');
  });
});
