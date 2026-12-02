import { Socket } from 'socket.io-client';

export type Ack<T> = { ok: true; data: T } | { ok: false; error: string };

/** Emits an event and resolves with its `{ ok, data | error }` ack. */
export function emit<T = any>(
  socket: Socket,
  event: string,
  payload: unknown,
): Promise<Ack<T>> {
  return socket.timeout(5000).emitWithAck(event, payload);
}

/** Resolves with the first `event` payload that satisfies `predicate`. */
export function waitFor<T = any>(
  socket: Socket,
  event: string,
  predicate: (payload: T) => boolean = () => true,
  timeoutMs = 8000,
): Promise<T> {
  return new Promise((resolve, reject) => {
    const listener = (payload: T) => {
      if (!predicate(payload)) return;
      clearTimeout(timer);
      socket.off(event, listener);
      resolve(payload);
    };
    const timer = setTimeout(() => {
      socket.off(event, listener);
      reject(new Error(`Timed out waiting for ${event}`));
    }, timeoutMs);
    socket.on(event, listener);
  });
}

/** Lets real time pass (race timings are checked for plausibility). */
export const pause = (ms: number) => new Promise(r => setTimeout(r, ms));
