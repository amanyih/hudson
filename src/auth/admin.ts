import { ForbiddenException } from '@nestjs/common';

/** Admins are the (verified) emails listed in ADMIN_EMAILS. */
export function isAdmin(user?: { email: string; verified?: boolean } | null) {
  // An unverified address proves nothing: anyone can sign up with it.
  if (!user?.verified) return false;
  const admins = (process.env.ADMIN_EMAILS ?? '')
    .split(',')
    .map(e => e.trim().toLowerCase())
    .filter(Boolean);
  return admins.includes(user.email.toLowerCase());
}

export function assertAdmin(
  user?: { email: string; verified?: boolean } | null,
) {
  if (!isAdmin(user)) throw new ForbiddenException('Admins only');
}
