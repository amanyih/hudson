import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Query,
} from '@nestjs/common';
import { User } from '@prisma/client';
import { GetUser } from '../auth/decorator/get-user.decorator';
import { Public } from '../auth/decorator/public.decorator';
import { InviteSearchDto } from './dto/search-user.dto';
import { UpdateUsernameDto, UsernameQueryDto } from './dto/username.dto';
import { UserService } from './user.service';

@Controller('user')
export class UserController {
  constructor(private readonly userService: UserService) {}

  @Get('me')
  me(@GetUser() user: User) {
    return this.userService.getMe(user.id);
  }

  @Patch('me/username')
  updateUsername(@Body() dto: UpdateUsernameDto, @GetUser() user: User) {
    return this.userService.updateUsername(user.id, dto.username);
  }

  @Get('username-available')
  usernameAvailable(@Query() query: UsernameQueryDto, @GetUser() user: User) {
    return this.userService.usernameAvailable(query.u, user.id);
  }

  /**
   * People the caller can invite: friends matching `q`, plus whoever owns the
   * exact username `q`. Never a directory of strangers.
   */
  @Get('invite-search')
  inviteSearch(@Query() query: InviteSearchDto, @GetUser() user: User) {
    return this.userService.inviteSearch(user.id, query.q, query.limit);
  }

  /** Deletes the caller's game data (results, races, badges). */
  @Delete('me')
  remove(@GetUser() user: User) {
    return this.userService.remove(user.id);
  }

  /** Public profile by id or by username. */
  @Public()
  @Get(':handle')
  findOne(@Param('handle') handle: string) {
    return this.userService.getPublicProfile(handle);
  }
}
