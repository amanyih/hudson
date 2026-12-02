import type { TestApp } from '../support/app';
import type { TestUser } from './user';

export type NotificationRow = {
  id: string;
  title: string;
  description: string;
  kind: string;
  type: string;
  targetUrl: string | null;
  readAt: string | null;
  action?: { type: string; state: string };
};

/** The user's notifications as the API lists them (newest first). */
export async function notificationsOf(
  app: TestApp,
  user: TestUser,
  query: object = {},
): Promise<NotificationRow[]> {
  const res = await app
    .http()
    .get('/api/notification')
    .query(query)
    .set(user.auth)
    .expect(200);
  return res.body.data;
}

export async function unreadCount(app: TestApp, user: TestUser) {
  const res = await app
    .http()
    .get('/api/notification/unread-count')
    .set(user.auth)
    .expect(200);
  return res.body.data.count as number;
}

/** Stores a plain notification for the user. */
export function storeNotification(
  app: TestApp,
  user: { id: string },
  data: Partial<{
    title: string;
    description: string;
    kind: string;
    targetUrl: string;
    createdAt: Date;
  }> = {},
) {
  return app.prisma.notification.create({
    data: {
      userId: user.id,
      title: data.title ?? 'Hello',
      description: data.description ?? 'A notification',
      kind: data.kind ?? 'info',
      targetUrl: data.targetUrl,
      createdAt: data.createdAt,
    },
  });
}
