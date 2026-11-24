-- Two-factor sign-in on (mirrored from Better Auth), for the Locked In badge.
ALTER TABLE "User" ADD COLUMN "twoFactor" BOOLEAN NOT NULL DEFAULT false;
