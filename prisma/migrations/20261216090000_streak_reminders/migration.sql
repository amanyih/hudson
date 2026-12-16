-- Daily streak reminders: the day each user was last reminded.
ALTER TABLE "User" ADD COLUMN "streakRemindedOn" TEXT;
