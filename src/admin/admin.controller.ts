import { Controller, Get } from '@nestjs/common';
import { User } from '@prisma/client';
import { assertAdmin, isAdmin } from '../auth/admin';
import { GetUser } from '../auth/decorator/get-user.decorator';
import { AdminService } from './admin.service';

/**
 * Insights for the emails in ADMIN_EMAILS. Aggregates only: see
 * AdminService for what is (and is never) returned.
 */
@Controller('admin')
export class AdminController {
  constructor(private readonly admin: AdminService) {}

  /** Whether to show the Admin link (any signed-in user may ask). */
  @Get('access')
  access(@GetUser() user: User) {
    return { admin: isAdmin(user) };
  }

  @Get('overview')
  overview(@GetUser() user: User) {
    assertAdmin(user);
    return this.admin.overview();
  }

  @Get('retention')
  retention(@GetUser() user: User) {
    assertAdmin(user);
    return this.admin.retention();
  }

  @Get('practice')
  practice(@GetUser() user: User) {
    assertAdmin(user);
    return this.admin.practice();
  }

  @Get('races')
  races(@GetUser() user: User) {
    assertAdmin(user);
    return this.admin.races();
  }

  @Get('system')
  system(@GetUser() user: User) {
    assertAdmin(user);
    return this.admin.system();
  }
}
