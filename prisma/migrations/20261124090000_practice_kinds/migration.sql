-- Practice kinds and lesson progress.
ALTER TABLE "Result" ADD COLUMN "kind" TEXT NOT NULL DEFAULT 'free';

CREATE TABLE "UserLessonProgress" (
    "userId" TEXT NOT NULL,
    "language" TEXT NOT NULL,
    "unlocked" INTEGER NOT NULL DEFAULT 6,
    "keys" JSONB NOT NULL DEFAULT '{}',
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "UserLessonProgress_pkey" PRIMARY KEY ("userId","language")
);

ALTER TABLE "UserLessonProgress" ADD CONSTRAINT "UserLessonProgress_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
