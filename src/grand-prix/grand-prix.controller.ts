import { Body, Controller, Get, HttpCode, Post } from '@nestjs/common';
import { User } from '@prisma/client';
import { IsBoolean } from 'class-validator';
import { GetUser } from '../auth/decorator/get-user.decorator';
import { Public } from '../auth/decorator/public.decorator';
import { GrandPrixService } from './grand-prix.service';

class RemindDto {
  @IsBoolean()
  on: boolean;
}

@Controller('grand-prix')
export class GrandPrixController {
  constructor(private readonly grandPrix: GrandPrixService) {}

  /** The next (or current) Grand Prix and the last winner. */
  @Public()
  @Get()
  status(@GetUser() user?: User) {
    return this.grandPrix.status(user?.id);
  }

  /** Into today's lobby once it's open (guests too). */
  @Post('join')
  @HttpCode(200)
  join(@GetUser() user: User) {
    return this.grandPrix.join(user.id);
  }

  /** Be told when the next Grand Prix lobby opens (signed-in accounts). */
  @Post('remind')
  @HttpCode(200)
  remind(@Body() body: RemindDto, @GetUser() user: User) {
    return this.grandPrix.remind(user.id, body.on);
  }
}
