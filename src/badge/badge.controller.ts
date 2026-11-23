import { Controller, Get, Param, ParseUUIDPipe } from '@nestjs/common';
import { Public } from '../auth/decorator/public.decorator';
import { BadgeService } from './badge.service';

/** Badges are seeded by the server and read-only over the API. */
@Public()
@Controller('badge')
export class BadgeController {
  constructor(private readonly badgeService: BadgeService) {}

  @Get()
  findAll() {
    return this.badgeService.findAll();
  }

  @Get(':id')
  findOne(@Param('id', ParseUUIDPipe) id: string) {
    return this.badgeService.findOne(id);
  }
}
