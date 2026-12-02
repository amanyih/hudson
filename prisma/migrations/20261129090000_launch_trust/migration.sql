-- Results that pass the consistency checks but look scripted are kept, unranked.
ALTER TABLE "Result" ADD COLUMN "flagged" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "Result" ADD COLUMN "flagReason" TEXT;

-- Server-observed race progress, [ms, position] pairs flattened.
ALTER TABLE "RaceResult" ADD COLUMN "timeline" INTEGER[] DEFAULT ARRAY[]::INTEGER[];
