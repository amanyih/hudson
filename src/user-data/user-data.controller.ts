import { Body, Controller, Get, Patch } from '@nestjs/common';
import { User } from '@prisma/client';
import { GetUser } from '../auth/decorator/get-user.decorator';
import { UpdateUserDataDto } from './dto/update-user-data.dto';
import { UserDataService } from './user-data.service';

@Controller('user-data')
export class UserDataController {
  constructor(private readonly userDataService: UserDataService) {}

  @Get('me')
  findMine(@GetUser() user: User) {
    return this.userDataService.findMine(user.id);
  }

  @Patch('me')
  update(@Body() dto: UpdateUserDataDto, @GetUser() user: User) {
    return this.userDataService.updateMine(user.id, dto);
  }
}
