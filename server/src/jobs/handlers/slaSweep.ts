import { prisma } from "../../db/prisma.js";
import { getSettings } from "../../settings/settingsService.js";
import { enqueue } from "../../jobs/queue.js";
import { ESCALATION_MS } from "../../sla/deadline.js";
import { logger } from "../../lib/logger.js";

// Periodic SLA escalation sweep. Finds undelivered doubts within the escalation
// window (12h before deadline, including overdue) that have not yet been escalated,
// marks each as triggered, and enqueues a one-time escalation email.
//
// Idempotency is at the DB level: escalationTriggeredAt is set before the email is
// enqueued and is part of the WHERE filter, and the sendEmail job uses a unique
// dedupeKey `escalation:<doubtId>`. Restart-safe — purely DB-driven, so a restart
// inside (or past) the window still detects and sends on the next run.
export async function slaSweep(now: Date = new Date()): Promise<void> {
  const cfg = await getSettings();
  const thresholdMs = cfg.escalationThresholdHours * 60 * 60 * 1000 || ESCALATION_MS;
  const cutoff = new Date(now.getTime() + thresholdMs);

  const due = await prisma.doubt.findMany({
    where: {
      deliveredAt: null,
      status: { notIn: ["ANSWERED", "CLOSED"] },
      escalationTriggeredAt: null,
      responseDeadlineAt: { not: null, lte: cutoff },
    },
    select: { id: true },
  });

  for (const d of due) {
    // Claim atomically: only the first sweep to flip escalationTriggeredAt enqueues.
    const claimed = await prisma.doubt.updateMany({
      where: { id: d.id, escalationTriggeredAt: null, deliveredAt: null },
      data: { escalationTriggeredAt: now, escalationEmailStatus: "PENDING" },
    });
    if (claimed.count === 0) continue;
    await enqueue("sendEmail", { type: "escalation", doubtId: d.id }, { dedupeKey: `escalation:${d.id}` });
  }

  if (due.length) logger.info({ escalated: due.length }, "SLA escalation sweep done");
}
