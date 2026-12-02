-- Days a user played the daily challenge (their daily streak).
CREATE TABLE "DailyPlay" (
    "userId" TEXT NOT NULL,
    "date" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DailyPlay_pkey" PRIMARY KEY ("userId","date")
);
ALTER TABLE "DailyPlay" ADD CONSTRAINT "DailyPlay_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Days already played before streaks were stored.
INSERT INTO "DailyPlay" ("userId", "date")
SELECT DISTINCT r."userId", d."date"
FROM "Result" r JOIN "DailyChallenge" d ON d."id" = r."dailyId"
ON CONFLICT DO NOTHING;
