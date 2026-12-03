import { OnModuleDestroy } from '@nestjs/common';
import {
  OnGatewayInit,
  WebSocketGateway,
  WebSocketServer,
} from '@nestjs/websockets';
import { Namespace } from 'socket.io';
import { AuthService } from '../auth/auth.service';
import { socketAuth } from '../auth/socket-auth';
import { NotificationService } from './notification.service';
import { telemetry } from '../telemetry/metrics';

const userRoom = (userId: string) => `user:${userId}`;

/** Pushes `notification:changed` to a user's open tabs; clients refetch. */
@WebSocketGateway({ namespace: 'notifications', transports: ['websocket'] })
export class NotificationGateway implements OnGatewayInit, OnModuleDestroy {
  @WebSocketServer()
  server: Namespace;

  constructor(
    private readonly auth: AuthService,
    private readonly notifications: NotificationService,
  ) {}

  private stopObserving?: () => void;

  afterInit(namespace: Namespace) {
    this.stopObserving = telemetry.observeSockets(
      namespace.name,
      () => namespace.sockets.size,
    );
    namespace.use(socketAuth(this.auth));
    namespace.on('connection', socket => {
      void socket.join(userRoom(socket.data.user.id));
    });
    this.notifications.events.on('changed', userIds => {
      for (const id of userIds) {
        this.server.to(userRoom(id)).emit('notification:changed');
      }
    });
  }

  onModuleDestroy() {
    this.stopObserving?.();
  }
}
