-- What a rated race meant for the racer: placement count and a new best.
ALTER TABLE "RaceResult" ADD COLUMN "ratedRaces" INTEGER;
ALTER TABLE "RaceResult" ADD COLUMN "newPeak" BOOLEAN NOT NULL DEFAULT false;
