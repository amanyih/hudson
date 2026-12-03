import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { GrowthService } from '../growth/growth.service';
import { ProgressService } from '../progress/progress.service';

/**
 * Moves a guest's racing (results, hosted races, seats, chat and
 * notifications) and the practice results they shared onto the account they just created or signed in to, then
 * removes the guest.
 */
@Injectable()
export class GuestMergeService {
  private readonly logger = new Logger(GuestMergeService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly progress: ProgressService,
    private readonly growth: GrowthService,
  ) {}

  async merge(targetId: string, guestSubject: string) {
    const guest = await this.prisma.user.findFirst({
      where: { betterAuthSubject: guestSubject, isGuest: true },
      select: { id: true, UserData: { select: { avatar: true } } },
    });
    if (!guest || guest.id === targetId) return { moved: 0 };
    const from = guest.id;

    const moved = await this.prisma.$transaction(async tx => {
      // Results: if both raced the same race (unlikely), keep the account's.
      const clash = await tx.raceResult.findMany({
        where: { userId: targetId },
        select: { raceId: true },
      });
      await tx.raceResult.deleteMany({
        where: { userId: from, raceId: { in: clash.map(c => c.raceId) } },
      });
      const { count } = await tx.raceResult.updateMany({
        where: { userId: from },
        data: { userId: targetId },
      });
      await tx.result.updateMany({
        where: { userId: from },
        data: { userId: targetId },
      });
      await tx.race.updateMany({
        where: { userId: from },
        data: { userId: targetId },
      });
      await tx.$executeRaw`
        UPDATE "Race"
        SET "participants" = array_replace("participants", ${from}, ${targetId}),
            "invitedUsers" = array_replace("invitedUsers", ${from}, ${targetId})
        WHERE ${from} = ANY("participants") OR ${from} = ANY("invitedUsers")`;
      await tx.message.updateMany({
        where: { senderId: from },
        data: { senderId: targetId },
      });
      await tx.notification.updateMany({
        where: { userId: from },
        data: { userId: targetId },
      });
      // Keep the avatar the guest picked if the account has none.
      const target = await tx.userData.findUnique({
        where: { userId: targetId },
        select: { avatar: true },
      });
      if (!target?.avatar && guest.UserData?.avatar) {
        await tx.userData.update({
          where: { userId: targetId },
          data: { avatar: guest.UserData.avatar },
        });
      }
      await tx.user.delete({ where: { id: from } });
      await this.progress.refreshWithin(tx, targetId);
      return count;
    });
    this.logger.log(
      { moved, userId: targetId },
      'Moved race results from a guest',
    );
    this.growth.record('guest_claimed', {
      userId: targetId,
      meta: { races: moved },
    });
    return { moved };
  }
}
