import { Module } from '@nestjs/common';
import { UserService } from './user.service';
import { AuthModule } from '../auth/auth.module';
import { GuestMergeService } from './guest-merge.service';
import { UserController } from './user.controller';

@Module({
  imports: [AuthModule],
  controllers: [UserController],
  providers: [UserService, GuestMergeService],
  exports: [UserService],
})
export class UserModule {}
