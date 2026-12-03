import { randomUUID } from 'node:crypto';
import { IncomingMessage, ServerResponse } from 'node:http';

export const REQUEST_ID_HEADER = 'x-request-id';

/** Ids we accept from callers: short, and safe to echo and log. */
const SAFE_ID = /^[\w-]{1,64}$/;

/**
 * The caller's `x-request-id` when it is safe to reuse (so a browser error
 * and our logs share one id), otherwise a fresh UUID.
 */
export function resolveRequestId(header: string | string[] | undefined) {
  const candidate = Array.isArray(header) ? header[0] : header;
  return candidate && SAFE_ID.test(candidate) ? candidate : randomUUID();
}

type WithId = IncomingMessage & { id?: string };

/**
 * Gives every request an id before anything else runs (body parsing errors
 * included) and echoes it in the response. The access log, every log line
 * written while handling the request, and error responses all carry it.
 */
export function requestId() {
  return (req: WithId, res: ServerResponse, next: () => void) => {
    req.id = resolveRequestId(req.headers[REQUEST_ID_HEADER]);
    res.setHeader(REQUEST_ID_HEADER, req.id);
    next();
  };
}
