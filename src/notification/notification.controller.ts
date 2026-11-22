import {
  Controller,
  DefaultValuePipe,
  Get,
  Param,
  ParseIntPipe,
  ParseUUIDPipe,
  Patch,
  Query,
} from '@nestjs/common';
import { User } from '@prisma/client';
import { GetUser } from '../auth/decorator/get-user.decorator';
import { NotificationService } from './notification.service';

@Controller('notification')
export class NotificationController {
  constructor(private readonly notificationService: NotificationService) {}

  @Get()
  list(
    @GetUser() user: User,
    @Query('limit', new DefaultValuePipe(25), ParseIntPipe) limit: number,
  ) {
    return this.notificationService.listForUser(
      user.id,
      Math.min(Math.max(limit, 1), 100),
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
  markRead(@Param('id', ParseUUIDPipe) id: string, @GetUser() user: User) {
    return this.notificationService.markRead(id, user.id);
  }
}
