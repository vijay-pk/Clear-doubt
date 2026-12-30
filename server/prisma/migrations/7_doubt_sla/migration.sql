-- Doubt response SLA + admin escalation, and enhance-answer Undo snapshot.
-- Hand-written (Prisma never run against prod with migrate dev). Idempotent.

-- Doubt: per-doubt SLA deadline, delivery completion signal, escalation tracking.
ALTER TABLE "Doubt" ADD COLUMN IF NOT EXISTS "responseDeadlineAt"       TIMESTAMP(3);
ALTER TABLE "Doubt" ADD COLUMN IF NOT EXISTS "deliveredAt"              TIMESTAMP(3);
ALTER TABLE "Doubt" ADD COLUMN IF NOT EXISTS "escalationTriggeredAt"    TIMESTAMP(3);
ALTER TABLE "Doubt" ADD COLUMN IF NOT EXISTS "escalationEmailStatus"    "EmailStatus";
ALTER TABLE "Doubt" ADD COLUMN IF NOT EXISTS "escalationEmailMessageId" TEXT;
ALTER TABLE "Doubt" ADD COLUMN IF NOT EXISTS "escalationError"          TEXT;
ALTER TABLE "Doubt" ADD COLUMN IF NOT EXISTS "escalationAttempts"       INTEGER NOT NULL DEFAULT 0;

-- ResponseDraft: pre-enhancement snapshot for Undo.
ALTER TABLE "ResponseDraft" ADD COLUMN IF NOT EXISTS "preEnhanceText" TEXT;

CREATE INDEX IF NOT EXISTS "Doubt_deliveredAt_idx"        ON "Doubt" ("deliveredAt");
CREATE INDEX IF NOT EXISTS "Doubt_responseDeadlineAt_idx" ON "Doubt" ("responseDeadlineAt");

-- Backfill deadlines for existing doubts. Mirrors businessDeadline() exactly:
-- 2 business days skipping Sat/Sun, preserving IST time-of-day. Calendar days to add,
-- keyed by IST day-of-week (DOW: 0=Sun..6=Sat): Thu(4)/Fri(5)=+4, Sat(6)=+3, else +2.
UPDATE "Doubt"
SET "responseDeadlineAt" = "createdAt" + (
  CASE EXTRACT(DOW FROM ("createdAt" AT TIME ZONE 'Asia/Kolkata'))
    WHEN 4 THEN INTERVAL '4 days'
    WHEN 5 THEN INTERVAL '4 days'
    WHEN 6 THEN INTERVAL '3 days'
    ELSE INTERVAL '2 days'
  END)
WHERE "responseDeadlineAt" IS NULL;

-- Already-answered/closed doubts are complete: set deliveredAt so they never escalate.
UPDATE "Doubt"
SET "deliveredAt" = "updatedAt"
WHERE "deliveredAt" IS NULL AND "status" IN ('ANSWERED', 'CLOSED');
