import {
  Controller,
  Get,
  Post,
  Body,
  Param,
  Delete,
  Query,
} from '@nestjs/common';
import { ResultService } from './result.service';
import { CreateResultDto } from './dto/create-result.dto';
import { PaginationDto } from '../shared/types/pagination.dto';
import { GetUser } from '../auth/decorator/get-user.decorator';
import { User } from '@prisma/client';

@Controller('result')
export class ResultController {
  constructor(private readonly resultService: ResultService) {}

  @Post()
  create(@Body() createResultDto: CreateResultDto, @GetUser() user: User) {
    return this.resultService.create(createResultDto, user.id);
  }

  @Get()
  findAll(@Query() paginationDto: PaginationDto) {
    return this.resultService.findAll(paginationDto);
  }

  @Get('me')
  findMine(@Query() paginationDto: PaginationDto, @GetUser() user: User) {
    return this.resultService.findForUser(user.id, paginationDto);
  }

  @Get('leaderboard')
  leaderboard(@Query() query: Record<string, string>) {
    return this.resultService.getLeaderboard({
      mode: query.mode,
      submode: query.submode ? Number(query.submode) : undefined,
      language: query.language,
      punctuation: query.punctuation ? query.punctuation === 'true' : undefined,
      numbers: query.numbers ? query.numbers === 'true' : undefined,
      limit: query.limit ? Number(query.limit) : undefined,
    });
  }

  @Get(':id')
  findOne(@Param('id') id: string) {
    return this.resultService.findOne(id);
  }

  @Delete(':id')
  remove(@Param('id') id: string) {
    return this.resultService.remove(id);
  }
}
