import { Injectable } from '@nestjs/common';
import { EventEmitter } from 'node:events';
import { NotificationType } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';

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

  listForUser(userId: string, limit = 25) {
    return this.prisma.notification.findMany({
      where: { userId },
      orderBy: { createdAt: 'desc' },
      take: Math.min(limit, 100),
    });
  }

  async unreadCount(userId: string) {
    return {
      count: await this.prisma.notification.count({
        where: {
          userId,
          readAt: null,
        },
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
