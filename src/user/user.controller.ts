import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { User } from '@prisma/client';
import { GetUser } from '../auth/decorator/get-user.decorator';
import { AuthService } from '../auth/auth.service';
import { Public } from '../auth/decorator/public.decorator';
import { ClaimGuestDto } from './dto/claim-guest.dto';
import { UpdatePreferencesDto } from './dto/preferences.dto';
import { InviteSearchDto } from './dto/search-user.dto';
import { UpdateUsernameDto, UsernameQueryDto } from './dto/username.dto';
import { GuestMergeService } from './guest-merge.service';
import { UserService } from './user.service';
import { ProgressService } from '../progress/progress.service';

@Controller('user')
export class UserController {
  constructor(
    private readonly userService: UserService,
    private readonly auth: AuthService,
    private readonly guestMerge: GuestMergeService,
    private readonly progress: ProgressService,
  ) {}

  /** Per badge: how far along you are ({ current, target, earned }). */
  @Get('me/badge-progress')
  badgeProgress(@GetUser() user: User) {
    return this.progress.badgeProgress(user.id);
  }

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

  /** Notification groups to mute, and whether your runs may be ghosts. */
  @Patch('me/preferences')
  updatePreferences(@Body() dto: UpdatePreferencesDto, @GetUser() user: User) {
    return this.userService.updatePreferences(user.id, dto);
  }

  /** Everything kept about you, as JSON. */
  @Get('me/export')
  exportData(@GetUser() user: User) {
    return this.userService.exportData(user.id);
  }

  /**
   * Called by the web server when a guest signs up or signs in: moves the
   * guest's races to the account. The token is signed by the web server.
   */
  @Public()
  @Post('claim-guest')
  @HttpCode(200)
  async claimGuest(@Body() dto: ClaimGuestDto) {
    const { user, guestSubject } = await this.auth.verifyGuestClaim(dto.token);
    return this.guestMerge.merge(user.id, guestSubject);
  }

  /** Public profile by id or by username. */
  @Public()
  @Get(':handle')
  findOne(@Param('handle') handle: string) {
    return this.userService.getPublicProfile(handle);
  }
}
