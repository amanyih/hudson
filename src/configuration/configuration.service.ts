import { Injectable } from '@nestjs/common';
import { Config } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import {
  DEFAULT_CONFIGURATION,
  UpdateConfigurationDto,
} from './dto/update-configuration.dto';

@Injectable()
export class ConfigurationService {
  constructor(private prisma: PrismaService) {}

  findMine(userId: string): Promise<Config> {
    return this.prisma.config.upsert({
      where: { userId },
      create: { userId, ...DEFAULT_CONFIGURATION },
      update: {},
    });
  }

  updateMine(userId: string, dto: UpdateConfigurationDto): Promise<Config> {
    const data = Object.fromEntries(
      Object.entries(dto).filter(([, value]) => value !== undefined),
    );
    return this.prisma.config.upsert({
      where: { userId },
      create: { userId, ...DEFAULT_CONFIGURATION, ...data },
      update: data,
    });
  }

  resetMine(userId: string): Promise<Config> {
    return this.prisma.config.upsert({
      where: { userId },
      create: { userId, ...DEFAULT_CONFIGURATION },
      update: DEFAULT_CONFIGURATION,
    });
  }
}
