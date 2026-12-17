import { Prisma } from '@prisma/client';

/**
 * Notification kinds grouped the way people think about turning them off.
 * Mirrors the kinds in tmcqueen features/shared/lib/notification-kinds.ts.
 */
export const NOTIFICATION_GROUPS = {
  invites: ['race_invite', 'race_rematch'],
  race_results: [
    'race_won',
    'race_podium',
    'race_finished',
    'race_dnf',
    'rating_placed',
    'rating_peak',
  ],
  friends: ['friend_request', 'friend_accepted'],
  progress: ['level_up', 'badge_*'],
  reminders: ['daily_reminder', 'grand_prix'],
} as const;

export type NotificationGroup = keyof typeof NOTIFICATION_GROUPS;
export const NOTIFICATION_GROUP_IDS = Object.keys(
  NOTIFICATION_GROUPS,
) as NotificationGroup[];

/** A `where` that leaves out the kinds in the muted groups. */
export function unmutedKinds(muted: string[]): Prisma.NotificationWhereInput {
  const kinds = muted.flatMap(
    group => NOTIFICATION_GROUPS[group as NotificationGroup] ?? [],
  );
  if (!kinds.length) return {};
  const exact = kinds.filter(k => !k.endsWith('*'));
  const prefixes = kinds.filter(k => k.endsWith('*')).map(k => k.slice(0, -1));
  return {
    NOT: {
      OR: [
        ...(exact.length ? [{ kind: { in: exact } }] : []),
        ...prefixes.map(prefix => ({ kind: { startsWith: prefix } })),
      ],
    },
  };
}
