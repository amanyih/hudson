import { Socket } from 'socket.io';
import { AuthService } from './auth.service';

/**
 * Socket.IO middleware: verifies the Better Auth JWT from `auth.token` (or a
 * Bearer header) before a connection is accepted and stores `{ user: { id } }`
 * on `socket.data`.
 */
export function socketAuth(auth: AuthService) {
  return async (socket: Socket, next: (err?: Error) => void) => {
    const header = socket.handshake.headers.authorization;
    const token =
      socket.handshake.auth?.token ??
      (header?.startsWith('Bearer ') ? header.slice(7) : undefined);
    if (!token) return next(new Error('Unauthorized'));
    try {
      const user = await auth.verifyBetterAuthToken(token);
      socket.data = { ...socket.data, user: { id: user.id } };
      next();
    } catch {
      next(new Error('Unauthorized'));
    }
  };
}
