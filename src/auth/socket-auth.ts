import { Logger } from '@nestjs/common';
import { Socket } from 'socket.io';
import { AuthService } from './auth.service';

const logger = new Logger('Socket');

/**
 * Socket.IO middleware: verifies the Better Auth JWT from `auth.token` (or a
 * Bearer header) before a connection is accepted and stores `{ user: { id } }`
 * on `socket.data`.
 *
 * Rejections are expected (expired tokens, signed-out tabs) and logged only
 * when debugging; key-server failures are logged by AuthService.
 */
export function socketAuth(auth: AuthService) {
  return async (socket: Socket, next: (err?: Error) => void) => {
    const namespace = socket.nsp.name;
    const header = socket.handshake.headers.authorization;
    const token =
      socket.handshake.auth?.token ??
      (header?.startsWith('Bearer ') ? header.slice(7) : undefined);
    if (!token) {
      logger.debug({ namespace, reason: 'missing-token' }, 'Socket rejected');
      return next(new Error('Unauthorized'));
    }
    try {
      const user = await auth.verifyBetterAuthToken(token);
      socket.data = { ...socket.data, user: { id: user.id } };
    } catch {
      logger.debug({ namespace, reason: 'invalid-token' }, 'Socket rejected');
      return next(new Error('Unauthorized'));
    }
    const context = {
      namespace,
      userId: socket.data.user.id,
      socketId: socket.id,
    };
    logger.debug(context, 'Socket connected');
    socket.once('disconnect', reason =>
      logger.debug({ ...context, reason }, 'Socket disconnected'),
    );
    next();
  };
}
