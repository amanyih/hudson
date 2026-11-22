import {
  OnGatewayInit,
  WebSocketGateway,
  WebSocketServer,
} from '@nestjs/websockets';
import { Namespace } from 'socket.io';
import { AuthService } from '../auth/auth.service';
import { socketAuth } from '../auth/socket-auth';
import { NotificationService } from './notification.service';

const userRoom = (userId: string) => `user:${userId}`;

/** Pushes `notification:changed` to a user's open tabs; clients refetch. */
@WebSocketGateway({ namespace: 'notifications', transports: ['websocket'] })
export class NotificationGateway implements OnGatewayInit {
  @WebSocketServer()
  server: Namespace;

  constructor(
    private readonly auth: AuthService,
    private readonly notifications: NotificationService,
  ) {}

  afterInit(namespace: Namespace) {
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
}
