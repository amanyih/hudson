import { Prisma } from '@prisma/client';
import { RANKED_KINDS } from '../shared/types/types.config';

/**
 * What counts toward bests, badges and boards, in one place.
 *
 * A ranked result is a typing test or adaptive run (drills, lessons and
 * passages are practice) that wasn't flagged as scripted. `alias` is the
 * SQL alias of the Result table, or '' when it isn't aliased.
 */
export function rankedResult(alias = 'r') {
  const col = (name: string) =>
    Prisma.raw(alias ? `${alias}."${name}"` : `"${name}"`);
  return Prisma.sql`${col('kind')} IN (${Prisma.join(RANKED_KINDS)}) AND NOT ${col('flagged')}`;
}

/** Prisma `where` form of rankedResult. */
export const RANKED_WHERE = {
  kind: { in: RANKED_KINDS },
  flagged: false,
} satisfies Prisma.ResultWhereInput;

/**
 * Who appears on public boards: real accounts with a verified email.
 * Guests and unverified sign-ups can still practice and race.
 */
export function publicTypist(userIdColumn = Prisma.raw('r."userId"')) {
  return Prisma.sql`${userIdColumn} IN (SELECT "id" FROM "User" WHERE "verified" AND NOT "isGuest")`;
}
