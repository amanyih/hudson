import {
  BadRequestException,
  HttpException,
  Logger,
  NotFoundException,
  OnModuleDestroy,
} from '@nestjs/common';
import {
  ConnectedSocket,
  MessageBody,
  OnGatewayDisconnect,
  OnGatewayInit,
  SubscribeMessage,
  WebSocketGateway,
  WebSocketServer,
} from '@nestjs/websockets';
import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { Namespace, Socket } from 'socket.io';
import { AuthService } from '../auth/auth.service';
import { socketAuth } from '../auth/socket-auth';
import {
  RaceFinishDto,
  RaceMessageDto,
  RaceProgressDto,
  RaceRefDto,
} from './dto/race-events.dto';
import { RaceEvents } from './events/race-event.enum';
import { ProgressBatcher } from './progress-batcher';
import { RaceService } from './race.service';
import { errorReporter } from '../telemetry/errors';
import { telemetry } from '../telemetry/metrics';

type Ack<T> = { ok: true; data: T } | { ok: false; error: string };

type SocketData = {
  user: { id: string };
  /** Races this socket is present in as a racer. */
  races: Set<string>;
};

const room = (raceId: string) => `race:${raceId}`;

function parse<T extends object>(Dto: new () => T, payload: unknown): T {
  const instance = plainToInstance(Dto, payload ?? {});
  const errors = validateSync(instance, {
    whitelist: true,
    forbidNonWhitelisted: true,
  });
  if (errors.length) {
    const messages = errors.flatMap(e => Object.values(e.constraints ?? {}));
    throw new BadRequestException(messages.join(', '));
  }
  return instance;
}

/**
 * Real-time race channel. Clients authenticate with a Better Auth JWT in
 * `auth.token`; every event is validated and acknowledged with
 * `{ ok, data | error }`. Race state changes are pushed as `race:state`.
 */
@WebSocketGateway({ namespace: 'race', transports: ['websocket'] })
export class RaceGateway
  implements OnGatewayInit, OnGatewayDisconnect, OnModuleDestroy
{
  private readonly logger = new Logger(RaceGateway.name);
  /** Live progress goes out in batches so big races stay cheap. */
  private readonly batches = new ProgressBatcher((raceId, updates) => {
    this.server
      .to(room(raceId))
      .emit(RaceEvents.PROGRESS_BATCH, { raceId, updates });
  });

  @WebSocketServer()
  server: Namespace;

  constructor(
    private readonly races: RaceService,
    private readonly auth: AuthService,
  ) {}

  private stopObserving?: () => void;

  afterInit(namespace: Namespace) {
    this.stopObserving = telemetry.observeSockets(
      namespace.name,
      () => namespace.sockets.size,
    );
    // Authenticate before the connection is accepted, so no event can arrive
    // from an unauthenticated socket.
    namespace.use(socketAuth(this.auth));
    namespace.use((socket, next) => {
      socket.data.races = new Set<string>();
      next();
    });

    this.races.events.on('state', raceId => {
      // Progress lands before the state that may end the race.
      this.batches.flushRace(raceId);
      void this.broadcastState(raceId);
    });
    this.races.events.on('progress', (raceId, userId, position, wpm) => {
      this.batches.push(raceId, { userId, position, wpm });
    });
  }

  onModuleDestroy() {
    this.stopObserving?.();
    this.batches.stop();
  }

  async handleDisconnect(client: Socket) {
    const data = client.data as SocketData | undefined;
    if (!data?.races) return;
    for (const raceId of data.races) {
      await this.races.disconnected(raceId, data.user.id).catch(error =>
        this.failed(error, 'Disconnect handling failed', {
          raceId,
          userId: data.user.id,
        }),
      );
    }
  }

  @SubscribeMessage(RaceEvents.WATCH)
  watch(@MessageBody() payload: unknown, @ConnectedSocket() client: Socket) {
    return this.run(async () => {
      const { raceId } = parse(RaceRefDto, payload);
      const { user, races } = client.data as SocketData;
      const state = await this.races.getState(raceId, user.id);
      await client.join(room(raceId));
      // Someone already racing who reconnects counts as present again.
      if (
        !races.has(raceId) &&
        state.participants.some(p => p.id === user.id)
      ) {
        races.add(raceId);
        this.races.connected(raceId, user.id);
        void this.broadcastState(raceId);
      }
      return this.races.snapshot(raceId);
    }, client);
  }

  @SubscribeMessage(RaceEvents.JOIN)
  join(@MessageBody() payload: unknown, @ConnectedSocket() client: Socket) {
    return this.run(async () => {
      const { raceId } = parse(RaceRefDto, payload);
      const { user, races } = client.data as SocketData;
      const state = await this.races.join(raceId, user.id);
      await client.join(room(raceId));
      if (
        !races.has(raceId) &&
        state.participants.some(p => p.id === user.id)
      ) {
        races.add(raceId);
        this.races.connected(raceId, user.id);
        void this.broadcastState(raceId);
      }
      return this.races.snapshot(raceId);
    }, client);
  }

  @SubscribeMessage(RaceEvents.LEAVE)
  leave(@MessageBody() payload: unknown, @ConnectedSocket() client: Socket) {
    return this.run(async () => {
      const { raceId } = parse(RaceRefDto, payload);
      const { user, races } = client.data as SocketData;
      await client.leave(room(raceId));
      await this.races.leave(raceId, user.id);
      if (races.delete(raceId)) {
        await this.races.disconnected(raceId, user.id);
      }
      return true;
    }, client);
  }

  @SubscribeMessage(RaceEvents.START)
  start(@MessageBody() payload: unknown, @ConnectedSocket() client: Socket) {
    return this.run(async () => {
      const { raceId } = parse(RaceRefDto, payload);
      return this.races.start(raceId, (client.data as SocketData).user.id);
    }, client);
  }

  @SubscribeMessage(RaceEvents.PROGRESS)
  progress(@MessageBody() payload: unknown, @ConnectedSocket() client: Socket) {
    return this.run(async () => {
      const { raceId, position } = parse(RaceProgressDto, payload);
      await this.races.reportProgress(
        raceId,
        (client.data as SocketData).user.id,
        position,
      );
      return true;
    }, client);
  }

  @SubscribeMessage(RaceEvents.FINISH)
  finish(@MessageBody() payload: unknown, @ConnectedSocket() client: Socket) {
    return this.run(async () => {
      const { raceId, typedText, mistakes, elapsedMs } = parse(
        RaceFinishDto,
        payload,
      );
      return this.races.finish(
        raceId,
        (client.data as SocketData).user.id,
        typedText,
        mistakes,
        elapsedMs,
      );
    }, client);
  }

  @SubscribeMessage(RaceEvents.MESSAGE)
  message(@MessageBody() payload: unknown, @ConnectedSocket() client: Socket) {
    return this.run(async () => {
      const { raceId, content } = parse(RaceMessageDto, payload);
      const message = await this.races.postMessage(
        raceId,
        (client.data as SocketData).user.id,
        content,
      );
      this.server.to(room(raceId)).emit(RaceEvents.MESSAGE, message);
      return message;
    }, client);
  }

  private async broadcastState(raceId: string) {
    try {
      const state = await this.races.snapshot(raceId);
      this.server.to(room(raceId)).emit(RaceEvents.STATE, state);
    } catch (error) {
      if (error instanceof NotFoundException) return; // race was deleted
      this.failed(error, 'Broadcasting state failed', { raceId });
    }
  }

  private failed(
    error: unknown,
    what: string,
    context: { raceId?: string; userId?: string },
  ) {
    this.logger.error({ err: error, ...context }, what);
    errorReporter.capture(error, { source: 'socket', ...context });
  }

  private async run<T>(
    handler: () => Promise<T>,
    client?: Socket,
  ): Promise<Ack<T>> {
    try {
      return { ok: true, data: await handler() };
    } catch (error) {
      if (error instanceof HttpException) {
        const body = error.getResponse();
        const message =
          typeof body === 'object' && body && 'message' in body
            ? body['message']
            : body;
        return {
          ok: false,
          error: Array.isArray(message) ? message.join(', ') : String(message),
        };
      }
      this.failed(error, 'Race socket handler failed', {
        userId: (client?.data as SocketData | undefined)?.user?.id,
      });
      return { ok: false, error: 'Something went wrong' };
    }
  }
}
