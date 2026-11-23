import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
} from '@nestjs/common';
import { User } from '@prisma/client';
import { GetUser } from '../auth/decorator/get-user.decorator';
import { FriendRequestDto } from './dto/friend-request.dto';
import { FriendService } from './friend.service';

@Controller('friend')
export class FriendController {
  constructor(private readonly friends: FriendService) {}

  @Get()
  list(@GetUser() user: User) {
    return this.friends.list(user.id);
  }

  /** How the caller relates to another player (for profile buttons). */
  @Get('with/:userId')
  relationship(
    @Param('userId', ParseUUIDPipe) otherId: string,
    @GetUser() user: User,
  ) {
    return this.friends.relationship(user.id, otherId);
  }

  @Post('request')
  request(@Body() dto: FriendRequestDto, @GetUser() user: User) {
    return this.friends.request(user.id, dto.username);
  }

  @Post(':id/accept')
  accept(@Param('id', ParseUUIDPipe) id: string, @GetUser() user: User) {
    return this.friends.accept(user.id, id);
  }

  @Delete(':id')
  remove(@Param('id', ParseUUIDPipe) id: string, @GetUser() user: User) {
    return this.friends.remove(user.id, id);
  }
}
