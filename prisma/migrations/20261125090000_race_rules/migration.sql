-- Per-race win rules and templates.
CREATE TYPE "WinRule" AS ENUM ('SCORE', 'FIRST_PAST_POST', 'PRECISION', 'SPEED');

ALTER TABLE "Race" ADD COLUMN "winRule" "WinRule" NOT NULL DEFAULT 'SCORE',
ADD COLUMN "minAccuracy" INTEGER NOT NULL DEFAULT 90,
ADD COLUMN "template" TEXT;
