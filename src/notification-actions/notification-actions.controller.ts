import {
  Controller,
  DefaultValuePipe,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseIntPipe,
  ParseUUIDPipe,
  Post,
  Query,
} from '@nestjs/common';
import { User } from '@prisma/client';
import { GetUser } from '../auth/decorator/get-user.decorator';
import { NotificationService } from '../notification/notification.service';
import { NotificationActionsService } from './notification-actions.service';

/**
 * Notifications you can act on in place: the list (with each one's live
 * action state), accept / decline, and dismiss.
 */
@Controller('notification')
export class NotificationActionsController {
  constructor(
    private readonly actions: NotificationActionsService,
    private readonly notifications: NotificationService,
  ) {}

  @Get()
  list(
    @GetUser() user: User,
    @Query('limit', new DefaultValuePipe(25), ParseIntPipe) limit: number,
  ) {
    return this.actions.list(user.id, Math.min(Math.max(limit, 1), 100));
  }

  @Post(':id/accept')
  @HttpCode(200)
  accept(@Param('id', ParseUUIDPipe) id: string, @GetUser() user: User) {
    return this.actions.accept(id, user.id);
  }

  @Post(':id/decline')
  @HttpCode(200)
  decline(@Param('id', ParseUUIDPipe) id: string, @GetUser() user: User) {
    return this.actions.decline(id, user.id);
  }

  /** Removes a notification from your list. */
  @Delete(':id')
  dismiss(@Param('id', ParseUUIDPipe) id: string, @GetUser() user: User) {
    return this.notifications.dismiss(id, user.id);
  }
}
