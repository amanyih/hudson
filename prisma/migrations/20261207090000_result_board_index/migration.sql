-- Leaderboards read each typist's best from this index alone instead of the
-- wide Result rows. CONCURRENTLY: results keep saving while it builds.
CREATE INDEX CONCURRENTLY IF NOT EXISTS "Result_board_best_idx" ON "Result"("mode", "submode", "testLanguage", "kind", "flagged", "userId", "wpm" DESC, "accuracy" DESC, "createdAt", "punctuation", "numbers", "rawWpm", "consistency");
