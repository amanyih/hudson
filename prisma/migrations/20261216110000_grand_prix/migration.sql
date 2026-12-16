-- The daily Grand Prix: one scheduled public race per UTC day.
ALTER TABLE "Race" ADD COLUMN "grandPrixDate" TEXT;
CREATE UNIQUE INDEX "Race_grandPrixDate_key" ON "Race"("grandPrixDate");

CREATE TABLE "GrandPrixSignup" (
    "date" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "notifiedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "GrandPrixSignup_pkey" PRIMARY KEY ("date","userId")
);
ALTER TABLE "GrandPrixSignup" ADD CONSTRAINT "GrandPrixSignup_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
