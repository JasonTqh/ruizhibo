BEGIN;

-- Both kinds required acknowledgement before this release. Keep that promise
-- for existing families without rewriting their view or confirmation times.
ALTER TABLE "Notice" ADD COLUMN "requiresConfirmation" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "Notice" ALTER COLUMN "requiresConfirmation" SET DEFAULT false;

COMMIT;
