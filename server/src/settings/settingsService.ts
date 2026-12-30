import { prisma } from "../db/prisma.js";
import { writeAudit } from "../audit/audit.js";

export type ReplyMode = "A" | "B" | "C"; // A=Manual, B=Supervised, C=Controlled Auto-Reply

export type WhatsAppProvider = "none" | "cloud" | "web";

export interface PlatformSettings {
  replyMode: ReplyMode;
  autoReplyPaused: boolean; // emergency global pause for mode C
  autoReplyMinConfidence: number; // 0..1 eligibility threshold
  autoReplyRequireEvidence: boolean; // require sufficient course evidence
  autoReplyImagesAllowed: boolean; // image doubts eligible for auto-reply?
  dataAiTrainingAllowed: boolean; // compliance lock — always false
  defaultDeliveryChannels: Array<"WEBSITE" | "EMAIL" | "WHATSAPP">;
  // WhatsApp sending backend: official Cloud API, or Baileys WhatsApp Web (QR).
  whatsappProvider: WhatsAppProvider;
  // WhatsApp Web is unofficial automation; a super admin must acknowledge the ban risk.
  whatsappWebRiskAck: boolean;
  // Student access lifecycle (all times UTC).
  studentExpiringSoonDays: number; // show "expiring soon" within this many days of expiry
  studentAccessGraceDays: number; // days after expiry before data is auto-deleted
  // Shared initial password assigned to every new student. SECURITY: a shared
  // credential is risky; the risk is mitigated by mustChangePassword=true, which
  // forces each student to replace it on first login before any access. Swap this
  // for per-student random passwords later without touching auth.
  studentTempPassword: string;
  // Email a configured address whenever a new student question arrives. The email
  // carries no student/question details — just a "new message" ping.
  newMessageNotifyEnabled: boolean;
  newMessageNotifyEmail: string;
  // Response SLA (display-only in the admin UI; deadlines are fixed per doubt at
  // submission and never recalculated). escalationRecipient receives the one-time
  // 12h-before-deadline alert and is read at send time.
  slaHours: number;
  slaWeekendExcluded: boolean;
  slaTimezone: string;
  escalationThresholdHours: number;
  escalationRecipient: string;
}

const DEFAULTS: PlatformSettings = {
  replyMode: "A",
  autoReplyPaused: false,
  autoReplyMinConfidence: 0.75,
  autoReplyRequireEvidence: true,
  autoReplyImagesAllowed: false,
  dataAiTrainingAllowed: false,
  defaultDeliveryChannels: ["WEBSITE", "EMAIL"],
  whatsappProvider: "none",
  whatsappWebRiskAck: false,
  studentExpiringSoonDays: 3,
  studentAccessGraceDays: 7,
  studentTempPassword: "MPBA@123",
  newMessageNotifyEnabled: false,
  newMessageNotifyEmail: "",
  slaHours: 48,
  slaWeekendExcluded: true,
  slaTimezone: "Asia/Kolkata",
  escalationThresholdHours: 12,
  escalationRecipient: "ameen.m@adways.in",
};

const KEY = "platform";

let cache: { value: PlatformSettings; at: number } | null = null;
const TTL = 5000;

export async function getSettings(): Promise<PlatformSettings> {
  if (cache && Date.now() - cache.at < TTL) return cache.value;
  const row = await prisma.setting.findUnique({ where: { key: KEY } });
  const stored = (row?.value as Partial<PlatformSettings> | undefined) ?? {};
  const value: PlatformSettings = {
    ...DEFAULTS,
    ...stored,
    // Compliance lock: training on platform data is never allowed, whatever is stored.
    dataAiTrainingAllowed: false,
  };
  cache = { value, at: Date.now() };
  return value;
}

export async function updateSettings(
  patch: Partial<PlatformSettings>,
  actorId: string,
): Promise<PlatformSettings> {
  const current = await getSettings();
  const next: PlatformSettings = {
    ...current,
    ...patch,
    dataAiTrainingAllowed: false, // locked
  };
  await prisma.setting.upsert({
    where: { key: KEY },
    create: { key: KEY, value: next as object, updatedById: actorId },
    update: { value: next as object, updatedById: actorId },
  });
  cache = null;
  await writeAudit({ actorId, action: "settings.update", entityType: "Setting", entityId: KEY, meta: patch });
  return next;
}

export function invalidateSettingsCache() {
  cache = null;
}

// Split a notify-email setting (one or more addresses, comma/semicolon/space
// separated) into a clean, de-duplicated list.
export function parseNotifyRecipients(raw: string): string[] {
  return [...new Set((raw ?? "").split(/[,;\s]+/).map((e) => e.trim()).filter(Boolean))];
}
