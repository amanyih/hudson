ALTER TABLE "Result" ADD COLUMN "keyStats" JSONB,
ADD COLUMN "bigramStats" JSONB;

CREATE TABLE "UserKeyStat" (
    "userId" TEXT NOT NULL,
    "language" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "misses" INTEGER NOT NULL DEFAULT 0,
    "latencySum" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "latencyCount" INTEGER NOT NULL DEFAULT 0,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "UserKeyStat_pkey" PRIMARY KEY ("userId","language","key")
);

CREATE TABLE "UserBigramStat" (
    "userId" TEXT NOT NULL,
    "language" TEXT NOT NULL,
    "bigram" TEXT NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "misses" INTEGER NOT NULL DEFAULT 0,
    "latencySum" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "latencyCount" INTEGER NOT NULL DEFAULT 0,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "UserBigramStat_pkey" PRIMARY KEY ("userId","language","bigram")
);

ALTER TABLE "UserKeyStat" ADD CONSTRAINT "UserKeyStat_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "UserBigramStat" ADD CONSTRAINT "UserBigramStat_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
