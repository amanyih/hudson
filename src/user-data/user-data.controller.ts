import {
  Controller,
  Get,
  Body,
  Patch,
  Param,
  Delete,
  ForbiddenException,
} from '@nestjs/common';
import { UserDataService } from './user-data.service';
import { UpdateUserDataDto } from './dto/update-user-data.dto';
import { GetUser } from '../auth/decorator/get-user.decorator';
import { User } from '@prisma/client';

@Controller('user-data')
export class UserDataController {
  constructor(private readonly userDataService: UserDataService) {}

  @Get()
  findAll() {
    return this.userDataService.findAll();
  }

  @Get('me')
  findMine(@GetUser() user: User) {
    return this.userDataService.findMine(user.id);
  }

  @Get(':id')
  findOne(@Param('id') id: string) {
    return this.userDataService.findOne(id);
  }

  @Patch('me')
  update(@Body() updateUserDatumDto: UpdateUserDataDto, @GetUser() user: User) {
    return this.userDataService.updateMine(user.id, updateUserDatumDto);
  }

  @Delete(':id')
  remove(@Param('id') id: string) {
    void id;
    throw new ForbiddenException('User statistics are server controlled');
  }
}
