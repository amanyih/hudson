-- Notification groups a user turned off, and whether their runs may be ghosts.
ALTER TABLE "User" ADD COLUMN "mutedNotifications" TEXT[] DEFAULT ARRAY[]::TEXT[];
ALTER TABLE "User" ADD COLUMN "allowGhost" BOOLEAN NOT NULL DEFAULT true;
