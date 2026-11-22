import { Controller, Get, Param, Patch, Query } from '@nestjs/common';
import { User } from '@prisma/client';
import { GetUser } from '../auth/decorator/get-user.decorator';
import { NotificationService } from './notification.service';

@Controller('notification')
export class NotificationController {
  constructor(private readonly notificationService: NotificationService) {}

  @Get()
  list(@GetUser() user: User, @Query('limit') limit?: string) {
    return this.notificationService.listForUser(
      user.id,
      limit ? Number(limit) : undefined,
    );
  }

  @Get('unread-count')
  unreadCount(@GetUser() user: User) {
    return this.notificationService.unreadCount(user.id);
  }

  @Patch('read-all')
  markAllRead(@GetUser() user: User) {
    return this.notificationService.markAllRead(user.id);
  }

  @Patch(':id/read')
  markRead(@Param('id') id: string, @GetUser() user: User) {
    return this.notificationService.markRead(id, user.id);
  }
}
