import { IncomingMessage, ServerResponse } from 'node:http';
import { describe, expect, it } from 'vitest';
import { requestId, resolveRequestId } from '../../../src/logging/request-id';

const UUID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

describe('resolveRequestId', () => {
  it.each([
    'abc-123',
    'a_b',
    'A'.repeat(64),
    '0198c3a2-7e4b-7c1d-9a7e-3f1d2c4b5a69',
  ])('keeps the caller id %s', id => expect(resolveRequestId(id)).toBe(id));

  it.each([
    ['missing', undefined],
    ['empty', ''],
    ['too long', 'a'.repeat(65)],
    ['spaces', 'a b'],
    ['a new line (log injection)', 'abc\n{"level":60}'],
    ['markup', '<script>'],
  ])('replaces a %s id with a fresh UUID', (_, header) => {
    expect(resolveRequestId(header)).toMatch(UUID);
  });

  it('uses the first of repeated headers', () => {
    expect(resolveRequestId(['first', 'second'])).toBe('first');
  });

  it('never hands out the same generated id twice', () => {
    expect(resolveRequestId(undefined)).not.toBe(resolveRequestId(undefined));
  });
});

describe('requestId middleware', () => {
  function run(headers: Record<string, string>) {
    const req = { headers } as IncomingMessage & { id?: string };
    const sent: Record<string, unknown> = {};
    const res = {
      setHeader: (name: string, value: unknown) => (sent[name] = value),
    } as unknown as ServerResponse;
    let nextCalled = false;
    requestId()(req, res, () => (nextCalled = true));
    return { req, sent, nextCalled };
  }

  it('tags the request, echoes the id and carries on', () => {
    const { req, sent, nextCalled } = run({ 'x-request-id': 'from-browser' });
    expect(req.id).toBe('from-browser');
    expect(sent['x-request-id']).toBe('from-browser');
    expect(nextCalled).toBe(true);
  });

  it('makes up an id when the caller sends none', () => {
    const { req, sent } = run({});
    expect(req.id).toMatch(UUID);
    expect(sent['x-request-id']).toBe(req.id);
  });
});
