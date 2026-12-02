import { IsInt, IsOptional, Min } from 'class-validator';
import {
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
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
/** ?limit: how many to list (25 by default; more than 100 lists 100). */
class NotificationListQueryDto {
  @IsOptional()
  @IsInt()
  @Min(1)
  limit: number = 25;
}

@Controller('notification')
export class NotificationActionsController {
  constructor(
    private readonly actions: NotificationActionsService,
    private readonly notifications: NotificationService,
  ) {}

  @Get()
  list(@GetUser() user: User, @Query() query: NotificationListQueryDto) {
    return this.actions.list(user.id, Math.min(query.limit, 100));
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
