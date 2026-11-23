-- A result its owner shared: viewable by anyone with /result/:id.
ALTER TABLE "Result" ADD COLUMN "shared" BOOLEAN NOT NULL DEFAULT false;
