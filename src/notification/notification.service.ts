import { Injectable } from '@nestjs/common';
import { EventEmitter } from 'node:events';
import { NotificationType } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { unmutedKinds } from './notification-groups';

export type CreateNotificationInput = {
  userId: string;
  title: string;
  description: string;
  type?: NotificationType;
  /** What it's about (picks the icon), e.g. friend_request. */
  kind?: string;
  targetUrl?: string;
};

@Injectable()
export class NotificationService {
  /** `changed` fires with user ids whose notifications changed. */
  readonly events = new EventEmitter<{ changed: [userIds: string[]] }>();

  constructor(private readonly prisma: PrismaService) {}

  /** Tell connected clients to refresh (call after the data is committed). */
  ping(userIds: string[]) {
    if (userIds.length) this.events.emit('changed', [...new Set(userIds)]);
  }

  /** Turned-off groups hide their notifications (they're still kept). */
  private async visible(userId: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { mutedNotifications: true },
    });
    return { userId, ...unmutedKinds(user?.mutedNotifications ?? []) };
  }

  async listForUser(userId: string, limit = 25) {
    return this.prisma.notification.findMany({
      where: await this.visible(userId),
      orderBy: { createdAt: 'desc' },
      take: Math.min(limit, 100),
    });
  }

  async unreadCount(userId: string) {
    return {
      count: await this.prisma.notification.count({
        where: { ...(await this.visible(userId)), readAt: null },
      }),
    };
  }

  async create(input: CreateNotificationInput) {
    const notification = await this.prisma.notification.create({ data: input });
    this.ping([input.userId]);
    return notification;
  }

  markRead(id: string, userId: string) {
    return this.prisma.notification.updateMany({
      where: {
        id,
        userId,
      },
      data: {
        readAt: new Date(),
      },
    });
  }

  /** Removes one of the user's notifications. */
  async dismiss(id: string, userId: string) {
    const { count } = await this.prisma.notification.deleteMany({
      where: { id, userId },
    });
    if (count) this.ping([userId]);
    return { dismissed: count > 0 };
  }

  markAllRead(userId: string) {
    return this.prisma.notification.updateMany({
      where: {
        userId,
        readAt: null,
      },
      data: {
        readAt: new Date(),
      },
    });
  }
}
