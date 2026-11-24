-- Quick race matchmaking: lobbies that start by themselves, filled with ghosts.
ALTER TABLE "Race" ADD COLUMN "quick" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "Race" ADD COLUMN "quickStartAt" TIMESTAMP(3);
ALTER TABLE "Race" ADD COLUMN "ghosts" JSONB;

CREATE INDEX "Race_quick_status_language_idx" ON "Race"("quick", "status", "language");
