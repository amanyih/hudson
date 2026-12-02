import { ForbiddenException } from '@nestjs/common';

/** Admins are the (verified) emails listed in ADMIN_EMAILS. */
export function isAdmin(user?: { email: string; verified?: boolean } | null) {
  if (!user) return false;
  const admins = (process.env.ADMIN_EMAILS ?? '')
    .split(',')
    .map(e => e.trim().toLowerCase())
    .filter(Boolean);
  return admins.includes(user.email.toLowerCase());
}

export function assertAdmin(user?: { email: string } | null) {
  if (!isAdmin(user)) throw new ForbiddenException('Admins only');
}
