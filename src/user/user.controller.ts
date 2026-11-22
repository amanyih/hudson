import {
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Query,
} from '@nestjs/common';
import { User } from '@prisma/client';
import { GetUser } from '../auth/decorator/get-user.decorator';
import { Public } from '../auth/decorator/public.decorator';
import { SearchUserDto } from './dto/search-user.dto';
import { UserService } from './user.service';

@Controller('user')
export class UserController {
  constructor(private readonly userService: UserService) {}

  @Get('me')
  me(@GetUser() user: User) {
    return this.userService.getMe(user.id);
  }

  /** Find other players by display name (e.g. to invite them to a race). */
  @Get('search')
  search(@Query() query: SearchUserDto, @GetUser() user: User) {
    return this.userService.search(query.q, query.limit, user.id);
  }

  /** Deletes the caller's game data (results, races, badges). */
  @Delete('me')
  remove(@GetUser() user: User) {
    return this.userService.remove(user.id);
  }

  @Public()
  @Get(':id')
  findOne(@Param('id', ParseUUIDPipe) id: string) {
    return this.userService.getPublicProfile(id);
  }
}
