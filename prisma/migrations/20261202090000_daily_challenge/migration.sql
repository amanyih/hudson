-- Daily challenge: one shared text per day and language.
CREATE TABLE "DailyChallenge" (
    "id" TEXT NOT NULL,
    "date" TEXT NOT NULL,
    "language" TEXT NOT NULL,
    "text" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DailyChallenge_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "DailyChallenge_date_language_key" ON "DailyChallenge"("date", "language");

ALTER TABLE "Result" ADD COLUMN "dailyId" TEXT;
CREATE INDEX "Result_dailyId_userId_createdAt_idx" ON "Result"("dailyId", "userId", "createdAt");
ALTER TABLE "Result" ADD CONSTRAINT "Result_dailyId_fkey" FOREIGN KEY ("dailyId") REFERENCES "DailyChallenge"("id") ON DELETE SET NULL ON UPDATE CASCADE;
