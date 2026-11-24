import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { FriendStatus, Notification, RaceStatus } from '@prisma/client';
import { FriendService } from '../friend/friend.service';
import { NotificationService } from '../notification/notification.service';
import { PrismaService } from '../prisma/prisma.service';
import { RaceService } from '../race/race.service';

/**
 * Where an actionable notification stands now (it's worked out from the
 * live friendship or race, so acting elsewhere shows up here too):
 *
 * - pending: the buttons still apply
 * - accepted / joined: done
 * - declined: turned down (or the request was withdrawn)
 * - expired: too late (the race started or ended)
 */
export type ActionState =
  'pending' | 'accepted' | 'declined' | 'joined' | 'expired';

export type NotificationAction = {
  type: 'friend_request' | 'race_invite';
  state: ActionState;
};

const FRIEND = 'friend_request';
const RACE_KINDS = new Set(['race_invite', 'race_rematch']);

const usernameOf = (n: Pick<Notification, 'targetUrl'>) =>
  n.targetUrl?.match(/^\/u\/([a-z0-9_]+)$/)?.[1];
const raceIdOf = (n: Pick<Notification, 'targetUrl'>) =>
  n.targetUrl?.match(/^\/typing\/race\/([0-9a-f-]{36})/)?.[1];

@Injectable()
export class NotificationActionsService {
  constructor(
    private prisma: PrismaService,
    private notifications: NotificationService,
    private friends: FriendService,
    private races: RaceService,
  ) {}

  /** The user's notifications, each actionable one with its `action`. */
  async list(userId: string, limit: number) {
    const items = await this.notifications.listForUser(userId, limit);
    const usernames = [
      ...new Set(
        items
          .filter(n => n.kind === FRIEND)
          .map(usernameOf)
          .filter(Boolean),
      ),
    ];
    const raceIds = [
      ...new Set(
        items
          .filter(n => RACE_KINDS.has(n.kind))
          .map(raceIdOf)
          .filter(Boolean),
      ),
    ];
    const requests = usernames.length
      ? await this.prisma.friendship.findMany({
          where: {
            addresseeId: userId,
            requester: { username: { in: usernames } },
          },
          select: {
            status: true,
            requester: { select: { username: true } },
          },
        })
      : [];
    const races = raceIds.length
      ? await this.prisma.race.findMany({
          where: { id: { in: raceIds } },
          select: {
            id: true,
            status: true,
            participants: true,
            invitedUsers: true,
          },
        })
      : [];
    const requestBy = new Map(requests.map(r => [r.requester.username, r]));
    const raceById = new Map(races.map(r => [r.id, r]));

    return items.map(n => {
      let action: NotificationAction | undefined;
      if (n.kind === FRIEND && usernameOf(n)) {
        const request = requestBy.get(usernameOf(n));
        action = {
          type: 'friend_request',
          state: !request
            ? 'declined'
            : request.status === FriendStatus.ACCEPTED
              ? 'accepted'
              : 'pending',
        };
      } else if (RACE_KINDS.has(n.kind) && raceIdOf(n)) {
        const race = raceById.get(raceIdOf(n));
        action = {
          type: 'race_invite',
          state: !race
            ? 'expired'
            : race.participants.includes(userId)
              ? 'joined'
              : race.status !== RaceStatus.WAITING
                ? 'expired'
                : race.invitedUsers.includes(userId)
                  ? 'pending'
                  : 'declined',
        };
      }
      return action ? { ...n, action } : n;
    });
  }

  private async owned(id: string, userId: string) {
    const n = await this.prisma.notification.findFirst({
      where: { id, userId },
    });
    if (!n) throw new NotFoundException('Notification not found');
    return n;
  }

  /** Accept a friend request, or join the race you were invited to. */
  async accept(id: string, userId: string) {
    const n = await this.owned(id, userId);
    await this.notifications.markRead(id, userId);
    if (n.kind === FRIEND) {
      const friendshipId = await this.requestId(n, userId);
      await this.friends.accept(userId, friendshipId);
      this.notifications.ping([userId]);
      return { state: 'accepted' as const, targetUrl: n.targetUrl };
    }
    if (RACE_KINDS.has(n.kind)) {
      const raceId = raceIdOf(n);
      if (!raceId) throw new BadRequestException('Nothing to join');
      const state = await this.races.join(raceId, userId);
      if (!state.participants.some(p => p.id === userId)) {
        throw new BadRequestException('This race has already started');
      }
      this.notifications.ping([userId]);
      return { state: 'joined' as const, targetUrl: `/typing/race/${raceId}` };
    }
    throw new BadRequestException('This notification has no action');
  }

  /** Decline a friend request or a race invite. */
  async decline(id: string, userId: string) {
    const n = await this.owned(id, userId);
    await this.notifications.markRead(id, userId);
    if (n.kind === FRIEND) {
      await this.friends.remove(userId, await this.requestId(n, userId));
    } else if (RACE_KINDS.has(n.kind)) {
      const raceId = raceIdOf(n);
      if (raceId) await this.races.declineInvite(raceId, userId);
    } else {
      throw new BadRequestException('This notification has no action');
    }
    this.notifications.ping([userId]);
    return { state: 'declined' as const };
  }

  private async requestId(n: Notification, userId: string) {
    const username = usernameOf(n);
    const request = username
      ? await this.prisma.friendship.findFirst({
          where: { addresseeId: userId, requester: { username } },
          select: { id: true },
        })
      : null;
    if (!request) {
      throw new NotFoundException('That friend request was withdrawn');
    }
    return request.id;
  }
}
