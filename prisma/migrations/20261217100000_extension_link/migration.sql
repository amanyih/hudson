-- Browsers with the Keys extension linked to an account, and their results.
CREATE TABLE "ExtensionLink" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastUsedAt" TIMESTAMP(3),
    CONSTRAINT "ExtensionLink_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "ExtensionLink_tokenHash_key" ON "ExtensionLink"("tokenHash");
CREATE INDEX "ExtensionLink_userId_idx" ON "ExtensionLink"("userId");
ALTER TABLE "ExtensionLink" ADD CONSTRAINT "ExtensionLink_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "ExtensionResult" (
    "userId" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "typedAt" TIMESTAMP(3) NOT NULL,
    "source" TEXT NOT NULL,
    "label" TEXT,
    "language" TEXT NOT NULL,
    "wpm" DOUBLE PRECISION NOT NULL,
    "rawWpm" DOUBLE PRECISION NOT NULL,
    "accuracy" DOUBLE PRECISION NOT NULL,
    "durationMs" INTEGER NOT NULL,
    "chars" INTEGER NOT NULL,
    "mistakes" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ExtensionResult_pkey" PRIMARY KEY ("userId","clientId")
);
ALTER TABLE "ExtensionResult" ADD CONSTRAINT "ExtensionResult_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
