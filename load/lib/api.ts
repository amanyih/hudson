import http, { RefinedResponse, ResponseType } from 'k6/http';
import { check } from 'k6';
import { API } from './config.ts';

type Method = 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';

export type Call = {
  method: Method;
  /** Path under /api, e.g. `/race/${id}`. */
  path: string;
  /**
   * The route, e.g. `GET /race/:id`: requests are grouped by it in results,
   * so ids in URLs don't make a metric series per request.
   */
  name: string;
  body?: unknown;
  token?: string;
  /** Status that counts as success (default 200, or 201 for POST). */
  expect?: number;
};

function params(call: Call) {
  const expected = call.expect ?? (call.method === 'POST' ? 201 : 200);
  return {
    expected,
    params: {
      headers: {
        'Content-Type': 'application/json',
        ...(call.token ? { Authorization: `Bearer ${call.token}` } : {}),
      },
      tags: { name: call.name, kind: call.method === 'GET' ? 'read' : 'write' },
      // Only the expected status counts as a success in http_req_failed.
      responseCallback: http.expectedStatuses(expected),
    },
  };
}

function verify(
  call: Call,
  expected: number,
  res: RefinedResponse<ResponseType>,
) {
  check(res, { [`${call.name} → ${expected}`]: r => r.status === expected });
  return res;
}

/** One request; returns the response's `data` (Hudson wraps every body). */
export function request<T = any>(call: Call): T | undefined {
  const { expected, params: p } = params(call);
  const body = call.body === undefined ? null : JSON.stringify(call.body);
  const res = verify(
    call,
    expected,
    http.request(call.method, `${API}${call.path}`, body, p),
  );
  return res.status === expected ? data<T>(res) : undefined;
}

/**
 * Several requests at once, the way a page load fires them; returns each
 * response's `data` in order.
 */
export function batch(calls: Call[]): unknown[] {
  const prepared = calls.map(call => ({ call, ...params(call) }));
  const responses = http.batch(
    prepared.map(({ call, params: p }) => ({
      method: call.method,
      url: `${API}${call.path}`,
      body: call.body === undefined ? null : JSON.stringify(call.body),
      params: p,
    })),
  );
  return responses.map((res, i) => {
    verify(prepared[i].call, prepared[i].expected, res);
    return res.status === prepared[i].expected ? data(res) : undefined;
  });
}

function data<T>(res: RefinedResponse<ResponseType>): T | undefined {
  try {
    return (res.json() as { data?: T })?.data;
  } catch {
    return undefined;
  }
}
