-- Usernames: add, backfill from display name / email, then enforce.
ALTER TABLE "User" ADD COLUMN "username" TEXT;

WITH base AS (
  SELECT u."id",
    LEFT(
      COALESCE(
        NULLIF(TRIM(BOTH '_' FROM REGEXP_REPLACE(LOWER(COALESCE(ud."displayName", '')), '[^a-z0-9_]+', '_', 'g')), ''),
        NULLIF(TRIM(BOTH '_' FROM REGEXP_REPLACE(LOWER(SPLIT_PART(u."email", '@', 1)), '[^a-z0-9_]+', '_', 'g')), ''),
        'racer'
      ),
      15
    ) AS slug
  FROM "User" u
  LEFT JOIN "UserData" ud ON ud."userId" = u."id"
),
padded AS (
  SELECT "id", CASE WHEN LENGTH(slug) < 3 THEN RPAD(slug, 3, '_') ELSE slug END AS slug
  FROM base
),
ranked AS (
  SELECT "id", slug, ROW_NUMBER() OVER (PARTITION BY slug ORDER BY "id") AS rn
  FROM padded
)
UPDATE "User" u
SET "username" = CASE
  WHEN r.rn = 1 THEN r.slug
  ELSE r.slug || '_' || SUBSTRING(MD5(u."id"), 1, 4)
END
FROM ranked r
WHERE r."id" = u."id";

ALTER TABLE "User" ALTER COLUMN "username" SET NOT NULL;
CREATE UNIQUE INDEX "User_username_key" ON "User"("username");

-- Friends
CREATE TYPE "FriendStatus" AS ENUM ('PENDING', 'ACCEPTED');

CREATE TABLE "Friendship" (
    "id" TEXT NOT NULL,
    "requesterId" TEXT NOT NULL,
    "addresseeId" TEXT NOT NULL,
    "status" "FriendStatus" NOT NULL DEFAULT 'PENDING',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "Friendship_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "Friendship_requesterId_addresseeId_key" ON "Friendship"("requesterId", "addresseeId");
CREATE INDEX "Friendship_addresseeId_status_idx" ON "Friendship"("addresseeId", "status");

ALTER TABLE "Friendship" ADD CONSTRAINT "Friendship_requesterId_fkey" FOREIGN KEY ("requesterId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "Friendship" ADD CONSTRAINT "Friendship_addresseeId_fkey" FOREIGN KEY ("addresseeId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
