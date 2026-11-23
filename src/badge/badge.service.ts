import {
  Injectable,
  NotFoundException,
  OnApplicationBootstrap,
} from '@nestjs/common';
import { Badge } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { BADGES } from './badge.definitions';

@Injectable()
export class BadgeService implements OnApplicationBootstrap {
  constructor(private prisma: PrismaService) {}

  /** Keep the badge table in sync with the definitions on every boot. */
  async onApplicationBootstrap() {
    for (const [sort, badge] of BADGES.entries()) {
      await this.prisma.badge.upsert({
        where: { key: badge.key },
        create: { ...badge, sort },
        update: { ...badge, sort },
      });
    }
  }

  findAll(): Promise<Badge[]> {
    return this.prisma.badge.findMany({
      orderBy: [{ sort: 'asc' }],
    });
  }

  async findOne(id: string): Promise<Badge> {
    const badge = await this.prisma.badge.findUnique({ where: { id } });
    if (!badge) {
      throw new NotFoundException('Badge not found');
    }
    return badge;
  }
}
