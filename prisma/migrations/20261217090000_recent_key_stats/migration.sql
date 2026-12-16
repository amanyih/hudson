-- Recency-weighted key and letter-pair counts; start from the lifetime totals.
ALTER TABLE "UserKeyStat"
  ADD COLUMN "recentAttempts" DOUBLE PRECISION NOT NULL DEFAULT 0,
  ADD COLUMN "recentMisses" DOUBLE PRECISION NOT NULL DEFAULT 0,
  ADD COLUMN "recentLatencySum" DOUBLE PRECISION NOT NULL DEFAULT 0,
  ADD COLUMN "recentLatencyCount" DOUBLE PRECISION NOT NULL DEFAULT 0;
UPDATE "UserKeyStat" SET
  "recentAttempts" = "attempts", "recentMisses" = "misses",
  "recentLatencySum" = "latencySum", "recentLatencyCount" = "latencyCount";

ALTER TABLE "UserBigramStat"
  ADD COLUMN "recentAttempts" DOUBLE PRECISION NOT NULL DEFAULT 0,
  ADD COLUMN "recentMisses" DOUBLE PRECISION NOT NULL DEFAULT 0,
  ADD COLUMN "recentLatencySum" DOUBLE PRECISION NOT NULL DEFAULT 0,
  ADD COLUMN "recentLatencyCount" DOUBLE PRECISION NOT NULL DEFAULT 0;
UPDATE "UserBigramStat" SET
  "recentAttempts" = "attempts", "recentMisses" = "misses",
  "recentLatencySum" = "latencySum", "recentLatencyCount" = "latencyCount";
