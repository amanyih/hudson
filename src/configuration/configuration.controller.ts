import { Body, Controller, Delete, Get, Patch } from '@nestjs/common';
import { User } from '@prisma/client';
import { GetUser } from '../auth/decorator/get-user.decorator';
import { ConfigurationService } from './configuration.service';
import { UpdateConfigurationDto } from './dto/update-configuration.dto';

@Controller('configuration')
export class ConfigurationController {
  constructor(private readonly configurationService: ConfigurationService) {}

  @Get('me')
  findMine(@GetUser() user: User) {
    return this.configurationService.findMine(user.id);
  }

  @Patch('me')
  update(@Body() dto: UpdateConfigurationDto, @GetUser() user: User) {
    return this.configurationService.updateMine(user.id, dto);
  }

  @Delete('me')
  reset(@GetUser() user: User) {
    return this.configurationService.resetMine(user.id);
  }
}
