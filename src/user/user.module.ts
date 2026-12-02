import { Module } from '@nestjs/common';
import { UserService } from './user.service';
import { AuthModule } from '../auth/auth.module';
import { ProgressModule } from '../progress/progress.module';
import { GuestMergeService } from './guest-merge.service';
import { UserController } from './user.controller';

@Module({
  imports: [AuthModule, ProgressModule],
  controllers: [UserController],
  providers: [UserService, GuestMergeService],
  exports: [UserService],
})
export class UserModule {}
