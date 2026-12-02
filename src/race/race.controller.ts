import { IsInt, IsOptional, Min } from 'class-validator';
import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  ParseUUIDPipe,
  Post,
  Query,
} from '@nestjs/common';
import { User } from '@prisma/client';
import { GetUser } from '../auth/decorator/get-user.decorator';
import { Public } from '../auth/decorator/public.decorator';
import {
  CreateRaceDto,
  RaceListQueryDto,
  InviteDto,
  QuickRaceDto,
  RaceNameDto,
  UpdateRaceDto,
} from './dto/create-race.dto';
import { RaceService } from './race.service';

/** ?limit: how many of your races (20 by default; more than 100 lists 100). */
class RaceResultsQueryDto {
  @IsOptional()
  @IsInt()
  @Min(1)
  limit: number = 20;
}

/**
 * HTTP side of races: creating, listing and reading. Joining, starting,
 * typing progress, finishing and chat happen over the `/race` socket.
 */
@Controller('race')
export class RaceController {
  constructor(private readonly raceService: RaceService) {}

  /**
   * Quick race: puts you in the fullest open quick lobby (or opens one). It
   * starts by itself within seconds; ghosts fill empty seats.
   */
  @Post('quick')
  quick(@Body() payload: QuickRaceDto, @GetUser() user: User) {
    return this.raceService.quick(user.id, payload.language);
  }

  @Post()
  create(@Body() payload: CreateRaceDto, @GetUser() user: User) {
    return this.raceService.create(payload, user.id);
  }

  /** Public races for guests; signed-in users also see their private ones. */
  @Public()
  @Get()
  listOpen(@Query() query: RaceListQueryDto, @GetUser() user?: User) {
    return this.raceService.listOpen(query, user?.id);
  }

  /** Live counts and the latest winners for the races page. */
  /** Summary for link previews of a shared race. */
  @Public()
  @Get(':id/card')
  card(@Param('id', ParseUUIDPipe) id: string) {
    return this.raceService.card(id);
  }

  @Public()
  @Get('pulse')
  pulse() {
    return this.raceService.pulse();
  }

  @Get('results/me')
  myResults(@GetUser() user: User, @Query() query: RaceResultsQueryDto) {
    return this.raceService.historyFor(user.id, Math.min(query.limit, 100));
  }

  @Get(':id')
  findOne(@Param('id', ParseUUIDPipe) id: string, @GetUser() user: User) {
    return this.raceService.getState(id, user.id);
  }

  /** Host changes lobby settings (name, length, language, …). */
  @Patch(':id')
  update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateRaceDto,
    @GetUser() user: User,
  ) {
    return this.raceService.update(id, user.id, dto);
  }

  /** Your name in this race only (your profile name doesn't change). */
  @Patch(':id/name')
  setName(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: RaceNameDto,
    @GetUser() user: User,
  ) {
    return this.raceService.setRaceName(id, user.id, dto.name);
  }

  @Post(':id/invite')
  invite(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: InviteDto,
    @GetUser() user: User,
  ) {
    return this.raceService.invite(id, user.id, dto.userIds);
  }

  /** Same settings, same racers: a fresh lobby everyone in the room can join. */
  @Post(':id/rematch')
  rematch(@Param('id', ParseUUIDPipe) id: string, @GetUser() user: User) {
    return this.raceService.rematch(id, user.id);
  }

  @Get(':id/messages')
  messages(@Param('id', ParseUUIDPipe) id: string, @GetUser() user: User) {
    return this.raceService.messages(id, user.id);
  }

  @Delete(':id')
  cancel(@Param('id', ParseUUIDPipe) id: string, @GetUser() user: User) {
    return this.raceService.cancel(id, user.id);
  }
}
