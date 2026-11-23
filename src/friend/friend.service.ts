import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { FriendStatus } from '@prisma/client';
import { NotificationService } from '../notification/notification.service';
import { PrismaService } from '../prisma/prisma.service';
import { ProgressService } from '../progress/progress.service';
import { PlayerSelect, PlayerSummary, toPlayer } from '../user/user.service';

export type Relationship =
  | { status: 'none' }
  | { status: 'self' }
  | {
      status: 'friends' | 'incoming' | 'outgoing';
      friendshipId: string;
    };

const withPlayers = {
  requester: { select: PlayerSelect },
  addressee: { select: PlayerSelect },
} as const;

@Injectable()
export class FriendService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationService,
    private readonly progress: ProgressService,
  ) {}

  /** Friend counts feed badges; recompute for both sides. */
  private async refreshBoth(a: string, b: string) {
    const [first, second] = await Promise.all([
      this.progress.refresh(a),
      this.progress.refresh(b),
    ]);
    const changed = [
      ...(first.length ? [a] : []),
      ...(second.length ? [b] : []),
    ];
    this.notifications.ping(changed);
  }

  /** Friends plus pending requests in both directions. */
  async list(userId: string) {
    const rows = await this.prisma.friendship.findMany({
      where: { OR: [{ requesterId: userId }, { addresseeId: userId }] },
      include: withPlayers,
      orderBy: { updatedAt: 'desc' },
    });
    const entry = (row: (typeof rows)[number], user: PlayerSummary) => ({
      friendshipId: row.id,
      since: row.updatedAt,
      user,
    });
    return {
      friends: rows
        .filter(r => r.status === FriendStatus.ACCEPTED)
        .map(r =>
          entry(
            r,
            toPlayer(r.requesterId === userId ? r.addressee : r.requester),
          ),
        ),
      incoming: rows
        .filter(
          r => r.status === FriendStatus.PENDING && r.addresseeId === userId,
        )
        .map(r => entry(r, toPlayer(r.requester))),
      outgoing: rows
        .filter(
          r => r.status === FriendStatus.PENDING && r.requesterId === userId,
        )
        .map(r => entry(r, toPlayer(r.addressee))),
    };
  }

  async relationship(userId: string, otherId: string): Promise<Relationship> {
    if (userId === otherId) return { status: 'self' };
    const row = await this.findBetween(userId, otherId);
    if (!row) return { status: 'none' };
    if (row.status === FriendStatus.ACCEPTED) {
      return { status: 'friends', friendshipId: row.id };
    }
    return {
      status: row.requesterId === userId ? 'outgoing' : 'incoming',
      friendshipId: row.id,
    };
  }

  /** Sends a request, or accepts theirs if they already asked us. */
  async request(userId: string, username: string): Promise<Relationship> {
    const [target, me] = await Promise.all([
      this.prisma.user.findFirst({
        where: { username, isGuest: false },
        select: { id: true },
      }),
      this.prisma.user.findUnique({
        where: { id: userId },
        select: { isGuest: true },
      }),
    ]);
    if (me?.isGuest) {
      throw new ForbiddenException('Create an account to add friends');
    }
    if (!target) throw new NotFoundException('No player with that username');
    if (target.id === userId) {
      throw new BadRequestException("You can't befriend yourself");
    }

    const existing = await this.findBetween(userId, target.id);
    if (existing) {
      if (
        existing.status === FriendStatus.PENDING &&
        existing.addresseeId === userId
      ) {
        return this.accept(userId, existing.id);
      }
      return this.relationship(userId, target.id);
    }

    const created = await this.prisma.friendship.create({
      data: { requesterId: userId, addresseeId: target.id },
      include: withPlayers,
    });
    const from = toPlayer(created.requester);
    await this.notifications.create({
      userId: target.id,
      title: 'Friend request',
      kind: 'friend_request',
      description: `${from.displayName} (@${from.username}) wants to be friends.`,
      targetUrl: `/u/${from.username}`,
    });
    return { status: 'outgoing', friendshipId: created.id };
  }

  async accept(userId: string, id: string): Promise<Relationship> {
    const row = await this.prisma.friendship.findUnique({ where: { id } });
    if (!row || (row.requesterId !== userId && row.addresseeId !== userId)) {
      throw new NotFoundException('Friend request not found');
    }
    if (row.status === FriendStatus.ACCEPTED) {
      return { status: 'friends', friendshipId: row.id };
    }
    if (row.addresseeId !== userId) {
      throw new ForbiddenException('Only the recipient can accept');
    }
    const updated = await this.prisma.friendship.update({
      where: { id },
      data: { status: FriendStatus.ACCEPTED },
      include: withPlayers,
    });
    await this.refreshBoth(row.requesterId, row.addresseeId);
    const by = toPlayer(updated.addressee);
    await this.notifications.create({
      userId: row.requesterId,
      title: 'Friend request accepted',
      kind: 'friend_accepted',
      description: `You and ${by.displayName} (@${by.username}) are now friends.`,
      type: 'SUCCESS',
      targetUrl: `/u/${by.username}`,
    });
    return { status: 'friends', friendshipId: id };
  }

  /** Declines, cancels or unfriends — either side may remove the row. */
  async remove(userId: string, id: string) {
    const { count } = await this.prisma.friendship.deleteMany({
      where: {
        id,
        OR: [{ requesterId: userId }, { addresseeId: userId }],
      },
    });
    if (!count) throw new NotFoundException('Friend request not found');
    return { status: 'none' as const };
  }

  private findBetween(a: string, b: string) {
    return this.prisma.friendship.findFirst({
      where: {
        OR: [
          { requesterId: a, addresseeId: b },
          { requesterId: b, addresseeId: a },
        ],
      },
    });
  }
}
