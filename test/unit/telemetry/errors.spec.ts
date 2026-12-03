import * as Sentry from '@sentry/node';
import type { ErrorEvent } from '@sentry/node';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  errorReporter,
  initErrorReporting,
  scrub,
} from '../../../src/telemetry/errors';
import { inSpan } from '../../../src/telemetry/tracing';
import { inMemoryTracing } from '../../support/telemetry';

const DSN = 'https://public@sentry.example.test/1';

/** Captures what would be sent to Sentry. */
function capture() {
  const events: any[] = [];
  const transport = (options: any) =>
    Sentry.createTransport(options, async request => {
      const body = String(request.body);
      for (const line of body.split('\n').slice(1)) {
        const item = JSON.parse(line);
        if (item.exception) events.push(item);
      }
      return { statusCode: 200 };
    });
  return { events, transport };
}

describe('initErrorReporting', () => {
  afterEach(() => Sentry.close());

  it('stays off without a DSN, and capturing is then a no-op', () => {
    expect(initErrorReporting({})).toBe(false);
    expect(
      errorReporter.capture(new Error('x'), { source: 'http' }),
    ).toBeUndefined();
  });
});

describe('errorReporter', () => {
  let sent: ReturnType<typeof capture>;
  let tracing: ReturnType<typeof inMemoryTracing>;

  beforeEach(() => {
    sent = capture();
    tracing = inMemoryTracing();
    initErrorReporting(
      { SENTRY_DSN: DSN, GIT_SHA: 'abc123', NODE_ENV: 'production' },
      { transport: sent.transport },
    );
  });
  afterEach(async () => {
    await Sentry.close();
    await tracing.stop();
  });

  it('reports an error with where it happened, the request and the user id', async () => {
    const id = errorReporter.capture(new Error('disk on fire'), {
      source: 'http',
      requestId: 'req-1',
      userId: 'user-1',
    });
    await Sentry.flush(1000);
    expect(id).toEqual(expect.any(String));
    expect(sent.events).toHaveLength(1);
    const [event] = sent.events;
    expect(event.exception.values[0]).toMatchObject({
      type: 'Error',
      value: 'disk on fire',
    });
    expect(event.tags).toEqual({ source: 'http', request_id: 'req-1' });
    expect(event.user).toEqual({ id: 'user-1' });
    expect(event.release).toBe('abc123');
    expect(event.environment).toBe('production');
    expect(event.request).toBeUndefined();
  });

  it('links the report to the active trace', async () => {
    let traceId = '';
    await inSpan('race.finalize', {}, async () => {
      const { trace } = await import('@opentelemetry/api');
      traceId = trace.getActiveSpan()!.spanContext().traceId;
      errorReporter.capture(new Error('x'), {
        source: 'race-timer',
        raceId: 'r1',
      });
    });
    await Sentry.flush(1000);
    expect(sent.events[0].tags).toEqual({
      source: 'race-timer',
      trace_id: traceId,
      race_id: 'r1',
    });
  });

  it('never sends email addresses found in error messages', async () => {
    // Built at run time: source lines quoted in the report must not match.
    const email = ['mater', 'tow.test'].join('@');
    errorReporter.capture(new Error(`no account for ${email}`), {
      source: 'http',
    });
    await Sentry.flush(1000);
    expect(JSON.stringify(sent.events)).not.toContain(email);
    expect(sent.events[0].exception.values[0].value).toBe(
      'no account for [email]',
    );
  });
});

describe('scrub', () => {
  it('keeps only the user id and drops request data and breadcrumbs', () => {
    const event = scrub({
      type: undefined,
      message: 'from lightning@rsrn.test',
      user: { id: 'u1', email: 'a@b.test', ip_address: '1.2.3.4' },
      request: { headers: { cookie: 'session=1' } },
      breadcrumbs: [{ message: 'GET /api/user/me' }],
    } as ErrorEvent);
    expect(event.user).toEqual({ id: 'u1' });
    expect(event.request).toBeUndefined();
    expect(event.breadcrumbs).toBeUndefined();
    expect(event.message).toBe('from [email]');
  });

  it('drops a user with no id entirely', () => {
    expect(scrub({ user: { email: 'a@b.test' } } as ErrorEvent).user).toEqual(
      {},
    );
  });
});
