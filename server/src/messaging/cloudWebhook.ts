import { prisma } from "../db/prisma.js";
import { logger } from "../lib/logger.js";

// Meta WhatsApp Cloud webhook payload (only the parts we use).
interface WebhookStatus {
  id: string;
  status: "sent" | "delivered" | "read" | "failed";
  recipient_id?: string;
  errors?: Array<{ title?: string; message?: string; code?: number }>;
}
interface WebhookInbound {
  from?: string;
  id?: string;
  type?: string;
}
interface WebhookBody {
  entry?: Array<{ changes?: Array<{ value?: { statuses?: WebhookStatus[]; messages?: WebhookInbound[] } }> }>;
}

// Delivery progression. A webhook only advances the status (never downgrades a
// message that already reached a later state) — which makes replays idempotent.
const RANK: Record<string, number> = { PENDING: 0, QUEUED: 1, SENDING: 2, SENT: 3, DELIVERED: 4, READ: 5 };
const STATUS_MAP: Record<WebhookStatus["status"], "SENT" | "DELIVERED" | "READ" | "FAILED"> = {
  sent: "SENT",
  delivered: "DELIVERED",
  read: "READ",
  failed: "FAILED",
};

async function applyStatus(s: WebhookStatus): Promise<void> {
  if (!s.id) return;
  const next = STATUS_MAP[s.status];
  if (!next) return;
  const log = await prisma.deliveryLog.findFirst({ where: { providerMessageId: s.id } });
  if (!log) return;

  if (next === "FAILED") {
    // A failure after the message already arrived (delivered/read) is ignored.
    if (log.status === "DELIVERED" || log.status === "READ") return;
    const reason = s.errors?.[0]?.message || s.errors?.[0]?.title || "WhatsApp reported delivery failure";
    await prisma.deliveryLog.update({ where: { id: log.id }, data: { status: "FAILED", error: reason.slice(0, 500) } });
    return;
  }
  // Only advance forward (idempotent on replays / out-of-order events).
  if ((RANK[next] ?? 0) <= (RANK[log.status] ?? 0)) return;
  await prisma.deliveryLog.update({ where: { id: log.id }, data: { status: next } });
}

async function applyInbound(m: WebhookInbound): Promise<void> {
  if (!m.from) return;
  // Opens the 24h customer-service window for this student. NOT a new doubt.
  const phone = m.from.startsWith("+") ? m.from : `+${m.from}`;
  await prisma.user.updateMany({ where: { phone, role: "STUDENT" }, data: { whatsappLastInboundAt: new Date() } });
}

// Process a verified Cloud API webhook. Status events update DeliveryLog by the
// provider message id; inbound student messages only open the 24h window.
export async function processCloudWebhook(bodyRaw: unknown): Promise<void> {
  const body = bodyRaw as WebhookBody;
  try {
    for (const entry of body.entry ?? []) {
      for (const change of entry.changes ?? []) {
        for (const s of change.value?.statuses ?? []) await applyStatus(s);
        for (const m of change.value?.messages ?? []) await applyInbound(m);
      }
    }
  } catch (err) {
    logger.warn({ err: err instanceof Error ? err.message : String(err) }, "whatsapp webhook processing error");
  }
}
