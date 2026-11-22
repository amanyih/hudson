import { Injectable, NotFoundException } from '@nestjs/common';
import { Badge } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';

@Injectable()
export class BadgeService {
  constructor(private prisma: PrismaService) {}

  findAll(): Promise<Badge[]> {
    return this.prisma.badge.findMany({
      orderBy: [{ type: 'asc' }, { xp: 'asc' }],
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
