import { Injectable } from '@nestjs/common';
import { UserData } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { UpdateUserDataDto } from './dto/update-user-data.dto';

@Injectable()
export class UserDataService {
  constructor(private prisma: PrismaService) {}

  findMine(userId: string): Promise<UserData> {
    return this.prisma.userData.upsert({
      where: { userId },
      create: { userId },
      update: {},
    });
  }

  /** Applies only the fields present in the request. */
  updateMine(userId: string, dto: UpdateUserDataDto): Promise<UserData> {
    const data = Object.fromEntries(
      Object.entries(dto).filter(([, value]) => value !== undefined),
    );
    return this.prisma.userData.upsert({
      where: { userId },
      create: { userId, ...data },
      update: data,
    });
  }
}
