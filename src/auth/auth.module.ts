import { Module } from '@nestjs/common';
import { AuthService } from './auth.service';
import { jwksProvider } from './jwks.provider';

@Module({
  providers: [AuthService, jwksProvider],
  exports: [AuthService],
})
export class AuthModule {}
