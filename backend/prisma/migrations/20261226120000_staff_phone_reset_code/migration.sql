-- Staff mobile numbers, and one-time codes for resetting a forgotten password by SMS.
ALTER TABLE "staff_user"
  ADD COLUMN "phone" VARCHAR(16),
  ADD COLUMN "reset_code_hash" VARCHAR(64),
  ADD COLUMN "reset_code_expires_at" TIMESTAMPTZ(3),
  ADD COLUMN "reset_code_attempts" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "reset_code_sent_at" TIMESTAMPTZ(3);
