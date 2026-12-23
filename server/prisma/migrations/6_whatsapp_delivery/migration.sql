-- WhatsApp Cloud API + email delivery of approved answers.
-- New delivery statuses, student WhatsApp consent + 24h-window tracking,
-- DeliveryLog template/attempt metadata, and a providerMessageId index for
-- webhook status lookups. Hand-written (see schema header): never run
-- `prisma migrate dev` here.

-- New DeliveryStatus values (safe on re-run; not used in this same migration).
ALTER TYPE "DeliveryStatus" ADD VALUE IF NOT EXISTS 'QUEUED';
ALTER TYPE "DeliveryStatus" ADD VALUE IF NOT EXISTS 'DELIVERED';
ALTER TYPE "DeliveryStatus" ADD VALUE IF NOT EXISTS 'READ';
ALTER TYPE "DeliveryStatus" ADD VALUE IF NOT EXISTS 'BLOCKED';

-- Student WhatsApp consent + last-inbound (24h customer-service window).
ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "whatsappConsent" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "whatsappConsentAt" TIMESTAMP(3);
ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "whatsappLastInboundAt" TIMESTAMP(3);

-- Existing students who gave a phone on enrolment are treated as consented.
UPDATE "User"
  SET "whatsappConsent" = true, "whatsappConsentAt" = now()
  WHERE "role" = 'STUDENT' AND "phone" IS NOT NULL AND "whatsappConsent" = false;

-- DeliveryLog: template flag + last attempt time + webhook lookup index.
ALTER TABLE "DeliveryLog" ADD COLUMN IF NOT EXISTS "templateUsed" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "DeliveryLog" ADD COLUMN IF NOT EXISTS "lastAttemptAt" TIMESTAMP(3);
CREATE INDEX IF NOT EXISTS "DeliveryLog_providerMessageId_idx" ON "DeliveryLog" ("providerMessageId");
