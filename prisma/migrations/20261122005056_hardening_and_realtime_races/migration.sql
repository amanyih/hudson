-- DropForeignKey
ALTER TABLE "Race" DROP CONSTRAINT "Race_userId_fkey";

-- AlterTable
ALTER TABLE "Config" ALTER COLUMN "time" SET DEFAULT 30;

-- AlterTable
ALTER TABLE "Race" ADD COLUMN     "endsAt" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "RaceResult" ADD COLUMN     "wpm" DOUBLE PRECISION NOT NULL DEFAULT 0;

-- CreateIndex
CREATE INDEX "Result_mode_submode_testLanguage_punctuation_numbers_wpm_idx" ON "Result"("mode", "submode", "testLanguage", "punctuation", "numbers", "wpm");

-- AddForeignKey
ALTER TABLE "Race" ADD CONSTRAINT "Race_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
