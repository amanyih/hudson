-- AlterTable
ALTER TABLE "Notification" ADD COLUMN "kind" TEXT NOT NULL DEFAULT 'info';

-- Backfill existing notifications from their titles.
UPDATE "Notification" SET "kind" = 'race_invite' WHERE "title" = 'Race invitation';
UPDATE "Notification" SET "kind" = 'race_won' WHERE "title" LIKE 'You won %';
UPDATE "Notification" SET "kind" = 'race_podium' WHERE "title" ~ '^You finished (2nd|3rd) ';
UPDATE "Notification" SET "kind" = 'race_finished' WHERE "title" LIKE 'You finished %' AND "kind" = 'info';
UPDATE "Notification" SET "kind" = 'race_dnf' WHERE "title" = 'Race over';
UPDATE "Notification" SET "kind" = 'friend_request' WHERE "title" = 'Friend request';
UPDATE "Notification" SET "kind" = 'friend_accepted' WHERE "title" = 'Friend request accepted';
UPDATE "Notification" n SET "kind" = 'badge_' || lower(b."type"::text)
  FROM "Badge" b
  WHERE n."title" = 'Badge unlocked: ' || b."name";
UPDATE "Notification" SET "kind" = 'badge' WHERE "title" LIKE 'Badge unlocked:%' AND "kind" = 'info';
