import { IncomingMessage, ServerResponse } from 'node:http';
import { Writable } from 'node:stream';
import pino from 'pino';
import { describe, expect, it } from 'vitest';
import {
  logOptionsFromEnv,
  pinoHttpOptions,
  REDACT_PATHS,
} from '../../../src/logging/logging.module';

describe('logOptionsFromEnv', () => {
  it('logs info and up as JSON in production', () => {
    expect(logOptionsFromEnv({ NODE_ENV: 'production' })).toEqual({
      level: 'info',
      pretty: false,
    });
  });

  it('pretty-prints in development', () => {
    expect(logOptionsFromEnv({ NODE_ENV: 'development' }).pretty).toBe(true);
    expect(logOptionsFromEnv({}).pretty).toBe(true);
  });

  it('stays quiet in tests', () => {
    expect(logOptionsFromEnv({ NODE_ENV: 'test' }).level).toBe('silent');
  });

  it('follows LOG_LEVEL', () => {
    expect(
      logOptionsFromEnv({ NODE_ENV: 'production', LOG_LEVEL: 'debug' }).level,
    ).toBe('debug');
    expect(
      logOptionsFromEnv({ NODE_ENV: 'test', LOG_LEVEL: 'warn' }).level,
    ).toBe('warn');
  });
});

describe('redaction', () => {
  function logged(obj: object) {
    let out = '';
    const stream = new Writable({
      write(chunk, _e, done) {
        out += chunk;
        done();
      },
    });
    pino(
      { redact: { paths: REDACT_PATHS, censor: '[redacted]' } },
      stream,
    ).info(obj, 'x');
    return JSON.parse(out);
  }

  it('hides emails, passwords and tokens at the top level and one level down', () => {
    const line = logged({
      email: 'a@b.test',
      password: 'hunter2',
      token: 'jwt',
      user: { id: 'u1', email: 'a@b.test', password: 'p', token: 't' },
    });
    expect(line.email).toBe('[redacted]');
    expect(line.password).toBe('[redacted]');
    expect(line.token).toBe('[redacted]');
    expect(line.user).toEqual({
      id: 'u1',
      email: '[redacted]',
      password: '[redacted]',
      token: '[redacted]',
    });
  });

  it('hides credentials in headers', () => {
    const line = logged({
      headers: {
        authorization: 'Bearer jwt',
        cookie: 'session=1',
        accept: '*/*',
      },
      req: { headers: { authorization: 'Bearer jwt' } },
    });
    expect(line.headers.authorization).toBe('[redacted]');
    expect(line.headers.cookie).toBe('[redacted]');
    expect(line.headers.accept).toBe('*/*');
    expect(line.req.headers).toBe('[redacted]');
  });
});

describe('pinoHttpOptions', () => {
  const options = pinoHttpOptions({ level: 'info', pretty: false });
  const req = (url: string, extra: object = {}) =>
    ({ url, method: 'GET', headers: {}, ...extra }) as IncomingMessage & {
      id?: string;
      user?: { id?: string };
    };
  const res = { statusCode: 200 } as ServerResponse;

  it('reuses the id the requestId middleware assigned', () => {
    expect(options.genReqId!(req('/', { id: 'abc' }), res)).toBe('abc');
  });

  it('skips access lines for health probes only', () => {
    const { ignore } = options.autoLogging as {
      ignore: (r: IncomingMessage) => boolean;
    };
    expect(ignore(req('/api/health/live'))).toBe(true);
    expect(ignore(req('/api/health/ready'))).toBe(true);
    expect(ignore(req('/api/health'))).toBe(true);
    expect(ignore(req('/api/user/me'))).toBe(false);
  });

  it('adds the signed-in user id, and nothing else about them', () => {
    const customProps = options.customProps as (
      r: IncomingMessage,
      s: ServerResponse,
    ) => object;
    expect(
      customProps(req('/', { user: { id: 'u1', email: 'a@b.test' } }), res),
    ).toEqual({ userId: 'u1' });
    expect(customProps(req('/'), res)).toEqual({});
  });

  it('keeps request and response entries to method, url and status', () => {
    const { req: reqSerializer, res: resSerializer } = options.serializers!;
    expect(
      reqSerializer({
        method: 'POST',
        url: '/api/result',
        headers: { authorization: 'Bearer jwt' },
        remoteAddress: '1.2.3.4',
      }),
    ).toEqual({ method: 'POST', url: '/api/result' });
    expect(
      resSerializer({ statusCode: 201, headers: { 'set-cookie': 'x' } }),
    ).toEqual({
      statusCode: 201,
    });
  });

  it('logs every access line at info; failures are logged by the filter', () => {
    const level = options.customLogLevel as () => string;
    expect(level()).toBe('info');
  });

  it('only pretty-prints to stdout in development', () => {
    expect(
      pinoHttpOptions({ level: 'info', pretty: true }).transport,
    ).toMatchObject({
      target: 'pino-pretty',
    });
    expect(options.transport).toBeUndefined();
  });
});
