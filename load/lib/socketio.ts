/**
 * Just enough of a Socket.IO v4 client for k6 (which has WebSockets but no
 * Socket.IO): websocket transport, one namespace, auth on connect, events,
 * acks and heartbeats.
 *
 * Wire format (Engine.IO v4 + Socket.IO v5):
 *   0{…}                 open (server, with pingInterval)
 *   2 / 3                ping (server) / pong (client)
 *   40/race,{"token"}    connect to /race with auth   → 40/race,{sid} | 44/race,{message}
 *   42/race,7["ev",{…}]  event, asking for ack 7     → 43/race,7[{…}]
 *   42/race,["ev",{…}]   event from the server
 */
import { clearTimeout, setTimeout } from 'k6/timers';
import { WebSocket } from 'k6/websockets';
import { Counter, Trend } from 'k6/metrics';
import { SOCKET_URL } from './config.ts';

/** Time from emitting an event to its ack, per event. */
export const ackDuration = new Trend('socketio_ack_duration', true);
/** Events that came back with `{ ok: false }` or no ack in time. */
export const ackFailures = new Counter('socketio_ack_failures');
/** Connections the server refused or that failed to open. */
export const connectFailures = new Counter('socketio_connect_failures');

export type Ack<T> = { ok: true; data: T } | { ok: false; error: string };
type Listener = (payload: any) => void;

export class SocketIO {
  private nextAck = 0;
  private readonly acks = new Map<number, (args: unknown[]) => void>();
  private readonly listeners = new Map<string, Set<Listener>>();
  /** Pending acks and waits: settled when the socket closes. */
  private readonly pending = new Set<() => void>();
  private closed = false;

  private constructor(
    private readonly ws: WebSocket,
    private readonly nsp: string,
  ) {}

  /** Opens a socket to `nsp`, authenticating with `token`. */
  static connect(
    nsp: string,
    token: string,
    timeoutMs = 10_000,
  ): Promise<SocketIO> {
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(SOCKET_URL, null, {
        tags: { name: `socket.io ${nsp}` },
      });
      const socket = new SocketIO(ws, nsp);
      const fail = (reason: string) => {
        clearTimeout(timer);
        connectFailures.add(1, { nsp });
        socket.close();
        reject(new Error(reason));
      };
      const timer = setTimeout(() => fail('connect timed out'), timeoutMs);

      ws.onerror = e => fail(`socket error: ${(e as any)?.error ?? e}`);
      ws.onclose = () => {
        clearTimeout(timer);
        socket.shutdown();
      };
      ws.onmessage = event => {
        const packet = String(event.data);
        switch (packet[0]) {
          case '0': // Engine.IO open → join the namespace.
            ws.send(`40${nsp},${JSON.stringify({ token })}`);
            return;
          case '2': // Heartbeat.
            ws.send('3');
            return;
          case '4':
            break;
          default:
            return;
        }
        const { type, ack, args } = parse(packet.slice(1), nsp);
        if (type === '0') {
          clearTimeout(timer);
          ws.onerror = () => socket.close();
          resolve(socket);
        } else if (type === '4') {
          fail(`connect refused: ${(args[0] as any)?.message ?? 'unknown'}`);
        } else if (type === '2') {
          const [event, payload] = args as [string, unknown];
          socket.listeners.get(event)?.forEach(fn => fn(payload));
        } else if (type === '3' && ack !== undefined) {
          socket.acks.get(ack)?.(args);
          socket.acks.delete(ack);
        }
      };
    });
  }

  /** Emits `event` and resolves with the server's `{ ok, data | error }`. */
  emit<T = any>(
    event: string,
    payload: unknown,
    timeoutMs = 5_000,
  ): Promise<Ack<T>> {
    const id = this.nextAck++;
    const started = Date.now();
    return new Promise(resolve => {
      if (this.closed) return resolve({ ok: false, error: 'socket closed' });
      const settle = (reply: Ack<T>) => {
        clearTimeout(timer);
        this.acks.delete(id);
        this.pending.delete(abandon);
        resolve(reply);
      };
      const abandon = () => settle({ ok: false, error: 'socket closed' });
      const timer = setTimeout(() => {
        ackFailures.add(1, { event, reason: 'timeout' });
        settle({ ok: false, error: 'ack timed out' });
      }, timeoutMs);
      this.pending.add(abandon);
      this.acks.set(id, args => {
        ackDuration.add(Date.now() - started, { event });
        const reply = args[0] as Ack<T>;
        if (!reply?.ok) ackFailures.add(1, { event, reason: 'refused' });
        settle(reply);
      });
      this.ws.send(`42${this.nsp},${id}${JSON.stringify([event, payload])}`);
    });
  }

  on(event: string, listener: Listener) {
    if (!this.listeners.has(event)) this.listeners.set(event, new Set());
    this.listeners.get(event).add(listener);
    return () => this.listeners.get(event)?.delete(listener);
  }

  /**
   * The first `event` whose payload passes `predicate`. Rejects on timeout
   * or when the socket closes; a wait nobody ends up awaiting is harmless.
   */
  waitFor<T = any>(
    event: string,
    predicate: (payload: T) => boolean = () => true,
    timeoutMs = 10_000,
  ): Promise<T> {
    const wait = new Promise<T>((resolve, reject) => {
      if (this.closed) return reject(new Error('socket closed'));
      const finish = (settle: () => void) => {
        clearTimeout(timer);
        off();
        this.pending.delete(abandon);
        settle();
      };
      const abandon = () =>
        finish(() => reject(new Error(`socket closed waiting for ${event}`)));
      const off = this.on(event, payload => {
        if (predicate(payload)) finish(() => resolve(payload));
      });
      const timer = setTimeout(
        () => finish(() => reject(new Error(`timed out waiting for ${event}`))),
        timeoutMs,
      );
      this.pending.add(abandon);
    });
    // Not an unhandled rejection when the journey moved on without it.
    wait.catch(() => undefined);
    return wait;
  }

  close() {
    if (this.closed) return;
    this.shutdown();
    this.ws.close();
  }

  /** Stops every timer this socket started, so the VU can move on. */
  private shutdown() {
    this.closed = true;
    for (const abandon of [...this.pending]) abandon();
    this.listeners.clear();
  }
}

/** Splits `<type>[/nsp,][ackId][json]` (the part after Engine.IO's `4`). */
function parse(body: string, nsp: string) {
  const type = body[0];
  let rest = body.slice(1);
  if (rest.startsWith(`${nsp},`)) rest = rest.slice(nsp.length + 1);
  const digits = /^\d+/.exec(rest)?.[0];
  const ack = digits === undefined ? undefined : Number(digits);
  if (digits) rest = rest.slice(digits.length);
  let args: unknown[] = [];
  if (rest) {
    const parsed = JSON.parse(rest);
    args = Array.isArray(parsed) ? parsed : [parsed];
  }
  return { type, ack, args };
}
