import {
  Controller,
  Get,
  Post,
  Body,
  Patch,
  Delete,
  Query,
} from '@nestjs/common';
import { ConfigurationService } from './configuration.service';
import { CreateConfigurationDto } from './dto/create-configuration.dto';
import { UpdateConfigurationDto } from './dto/update-configuration.dto';
import { PaginationDto } from '../shared/types/pagination.dto';
import { GetUser } from '../auth/decorator/get-user.decorator';
import { User } from '@prisma/client';

@Controller('configuration')
export class ConfigurationController {
  constructor(private readonly configurationService: ConfigurationService) {}

  @Post()
  create(
    @Body() createConfigurationDto: CreateConfigurationDto,
    @GetUser() user: User,
  ) {
    return this.configurationService.create(createConfigurationDto, user.id);
  }

  @Get()
  findAll(@Query() paginationDto: PaginationDto) {
    return this.configurationService.findAll(paginationDto);
  }

  @Get('me')
  findMine(@GetUser() user: User) {
    return this.configurationService.findMine(user.id);
  }

  @Patch('me')
  update(
    @Body() updateConfigurationDto: UpdateConfigurationDto,
    @GetUser() user: User,
  ) {
    return this.configurationService.updateMine(
      user.id,
      updateConfigurationDto,
    );
  }

  @Delete('me')
  remove(@GetUser() user: User) {
    return this.configurationService.resetMine(user.id);
  }
}
