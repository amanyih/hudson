-- Race rating: Elo across racers (src/race/rating.ts).
ALTER TABLE "User" ADD COLUMN "raceRating" INTEGER NOT NULL DEFAULT 1000;
ALTER TABLE "User" ADD COLUMN "ratedRaces" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "User" ADD COLUMN "peakRating" INTEGER NOT NULL DEFAULT 1000;
ALTER TABLE "RaceResult" ADD COLUMN "ratingBefore" INTEGER;
ALTER TABLE "RaceResult" ADD COLUMN "ratingChange" INTEGER;
CREATE INDEX "User_raceRating_idx" ON "User"("raceRating" DESC) WHERE "ratedRaces" >= 5;
