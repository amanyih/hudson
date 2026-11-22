import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { RaceService } from './race.service';
import { CreateRaceDto } from './dto/create-race.dto';
import { PaginationDto } from '../shared/types/pagination.dto';
import { UpdateRaceDto } from './dto/update-race.dto';
import { RaceResultService } from '../race-result/race-result.service';
import { GetUser } from '../auth/decorator/get-user.decorator';
import { User } from '@prisma/client';
import { EndRaceDto } from './dto/end-race.dto';

@Controller('race')
export class RaceController {
  constructor(
    private readonly raceService: RaceService,
    private readonly raceResultService: RaceResultService,
  ) {}

  @Post()
  create(@Body() payload: CreateRaceDto, @GetUser() user: User) {
    return this.raceService.create(payload, user.id);
  }

  @Get()
  findAll(@Query() paginationDto: PaginationDto, @GetUser() user: User) {
    return this.raceService.findAll(paginationDto, user.id);
  }

  @Get('leaderboard')
  leaderboard(@Query('limit') limit?: string) {
    return this.raceService.getRaceLeaderboard(
      limit ? Number(limit) : undefined,
    );
  }

  @Get('results/me')
  getMyResults(@GetUser() user: User) {
    return this.raceResultService.getResultsForUser(user.id);
  }

  @Get('wins/me')
  getMyWins(@GetUser() user: User) {
    return this.raceResultService.getWinsForUser(user.id);
  }

  @Delete('race-result/:id')
  removeRaceResult(@Param('id') id: string) {
    return this.raceResultService.deleteById(id);
  }

  @Get(':id/results')
  getResults(@Param('id') id: string) {
    return this.raceResultService.getResultsForRace(id);
  }

  @Get(':id/messages')
  getMessages(@Param('id') id: string, @GetUser() user: User) {
    return this.raceService.getMessages(id, user.id);
  }

  @Post(':id/messages')
  createMessage(
    @Param('id') id: string,
    @Body('content') content: string,
    @GetUser() user: User,
  ) {
    return this.raceService.createMessage(id, user.id, content);
  }

  @Post(':id/join')
  join(@Param('id') id: string, @GetUser() user: User) {
    return this.raceService.joinRace(user.id, id);
  }

  @Post(':id/start')
  start(@Param('id') id: string, @GetUser() user: User) {
    return this.raceService.startRace(id, user.id);
  }

  @Post(':id/finish')
  finish(
    @Param('id') id: string,
    @Body() payload: Omit<EndRaceDto, 'raceId'>,
    @GetUser() user: User,
  ) {
    return this.raceService.endRace({ ...payload, raceId: id }, user.id);
  }

  @Get(':id')
  findOne(@Param('id') id: string, @GetUser() user: User) {
    return this.raceService.findOneForUser(id, user.id);
  }

  @Patch(':id')
  update(
    @Param('id') id: string,
    @Body() payload: UpdateRaceDto,
    @GetUser() user: User,
  ) {
    return this.raceService.update(id, payload, user.id);
  }

  @Delete(':id')
  remove(@Param('id') id: string, @GetUser() user: User) {
    return this.raceService.remove(id, user.id);
  }
}
