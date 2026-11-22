import {
  ConnectedSocket,
  MessageBody,
  OnGatewayConnection,
  SubscribeMessage,
  WebSocketGateway,
  WebSocketServer,
} from '@nestjs/websockets';
import { Server, Socket } from 'socket.io';
import { RaceService } from './race.service';
import { JoinLobbyDto } from './dto/join-lobby.dto';
import { RaceEvents } from './events/race-event.enum';
import { StartRaceDto } from './dto/start-race.dto';
import { UpdateTypingProgress } from './dto/update-typing-progress.dto';
import { ExtendStartTimeDto } from './dto/extend-start-time.dto';
import { RaceResultService } from '../race-result/race-result.service';
import { EndRaceDto } from './dto/end-race.dto';
import { UseFilters } from '@nestjs/common';
import { WebScoketExceptionFilter } from '../filters/websocket-exception.filter';
import { AuthService } from '../auth/auth.service';

@UseFilters(new WebScoketExceptionFilter())
@WebSocketGateway({ namespace: 'race', transports: ['websocket'] })
export class RaceGateway implements OnGatewayConnection {
  @WebSocketServer()
  server: Server;

  constructor(
    private readonly raceService: RaceService,
    private readonly raceResultService: RaceResultService,
    private readonly authService: AuthService,
  ) {}

  async handleConnection(client: Socket) {
    const token =
      client.handshake.auth?.token ||
      client.handshake.headers.authorization?.replace(/^Bearer /, '');

    if (!token) {
      client.disconnect(true);
      return;
    }

    try {
      const user = await this.authService.verifyBetterAuthToken(token);
      client.data.user = user;
      client.join(user.id);
    } catch (_error) {
      client.disconnect(true);
    }
  }

  @SubscribeMessage(RaceEvents.JOIN_RACE)
  async joinLobby(
    @MessageBody() payload: JoinLobbyDto,
    @ConnectedSocket() client: Socket,
  ) {
    const userId = client.data.user.id;
    const { raceId } = payload;

    const participants = await this.raceService.joinRace(userId, raceId);
    await client.join(raceId);

    this.sendToRoom(raceId, RaceEvents.UPDATE_PARTICIPANTS, participants);
    return { ok: true, data: participants };
  }

  @SubscribeMessage(RaceEvents.START_RACE)
  async startRace(
    @MessageBody() payload: StartRaceDto,
    @ConnectedSocket() client: Socket,
  ) {
    const { raceId } = payload;

    const updatedRace = await this.raceService.startRace(
      raceId,
      client.data.user.id,
    );

    this.sendToRoom(raceId, RaceEvents.START_COUNTDOWN, updatedRace);
    return { ok: true, data: updatedRace };
  }

  @SubscribeMessage(RaceEvents.TYPING_PROGRESS)
  async updateTypingProgress(
    @MessageBody() payload: UpdateTypingProgress,
    @ConnectedSocket() client: Socket,
  ) {
    const { raceId, charIndex, wordIndex } = payload;

    this.sendToRoom(raceId, RaceEvents.TYPING_PROGRESS, {
      raceId,
      charIndex,
      wordIndex,
      userId: client.data.user.id,
    });
    return { ok: true };
  }

  @SubscribeMessage(RaceEvents.EXTEND_START_TIME)
  async extendStartTime(
    @MessageBody() payload: ExtendStartTimeDto,
    @ConnectedSocket() client: Socket,
  ) {
    const { id, duration } = payload;

    const updatedRace = await this.raceService.extendStartTime(
      id,
      duration,
      client.data.user.id,
    );

    this.sendToRoom(id, RaceEvents.EXTEND_START_TIME, updatedRace);
    return { ok: true, data: updatedRace };
  }

  @SubscribeMessage(RaceEvents.END_RACE)
  async endRace(
    @MessageBody() payload: EndRaceDto,
    @ConnectedSocket() client: Socket,
  ) {
    const raceResults = await this.raceService.endRace(
      payload,
      client.data.user.id,
    );

    this.sendToRoom(payload.raceId, RaceEvents.BROADCAST_RESULTS, raceResults);
    return { ok: true, data: raceResults };
  }
  sendToRoom(raceId: string, event: RaceEvents, data: any) {
    this.server.to(raceId).emit(event, data);
  }
}
