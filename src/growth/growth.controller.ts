import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  HttpCode,
  Post,
  Query,
} from '@nestjs/common';
import { User } from '@prisma/client';
import { IsIn, IsInt, IsOptional, IsUUID, Max, Min } from 'class-validator';
import { Type } from 'class-transformer';
import { GetUser } from '../auth/decorator/get-user.decorator';
import { Public } from '../auth/decorator/public.decorator';
import { GrowthService } from './growth.service';

class ShareDto {
  @IsIn(['race', 'test', 'daily'])
  target: 'race' | 'test' | 'daily';

  @IsIn(['link', 'image', 'native'])
  method: 'link' | 'image' | 'native';

  @IsOptional()
  @IsUUID()
  raceId?: string;
}

class WeeksDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(52)
  weeks?: number;
}

@Controller('growth')
export class GrowthController {
  constructor(private readonly growth: GrowthService) {}

  /** Someone shared a result (works without an account). */
  @Public()
  @Post('share')
  @HttpCode(204)
  share(@Body() dto: ShareDto, @GetUser() user?: User) {
    this.growth.record('share', {
      userId: user?.id,
      raceId: dto.raceId,
      meta: { target: dto.target, method: dto.method },
    });
  }

  /** Weekly growth numbers, for the emails in ADMIN_EMAILS only. */
  @Get('weekly')
  weekly(@Query() q: WeeksDto, @GetUser() user: User) {
    const admins = (process.env.ADMIN_EMAILS ?? '')
      .split(',')
      .map(e => e.trim().toLowerCase())
      .filter(Boolean);
    if (!admins.includes(user.email.toLowerCase())) {
      throw new ForbiddenException('Admins only');
    }
    return this.growth.weekly(q.weeks ?? 8);
  }
}
