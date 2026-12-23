import { Router } from "express";
import { prisma } from "../../db/prisma.js";
import { asyncHandler } from "../../http/helpers.js";
import { enqueue } from "../../jobs/queue.js";
import { finalText } from "../../responses/approvalService.js";
import { badRequest, notFound } from "../../lib/errors.js";

export const logsRouter = Router();

// Statuses that mean the message already went out — retry is refused.
const DELIVERED = new Set(["SENT", "DELIVERED", "READ"]);

logsRouter.get(
  "/delivery-logs",
  asyncHandler(async (req, res) => {
    const channel = req.query.channel as string | undefined;
    const status = req.query.status as string | undefined;
    const logs = await prisma.deliveryLog.findMany({
      where: { ...(channel ? { channel: channel as never } : {}), ...(status ? { status: status as never } : {}) },
      orderBy: { createdAt: "desc" },
      take: 200,
      include: {
        draft: {
          select: {
            id: true,
            doubtId: true,
            editedText: true,
            answerText: true,
            decidedAt: true,
            doubt: { select: { title: true, student: { select: { name: true } } } },
            questionMessage: { select: { body: true } },
          },
        },
      },
    });
    res.json({
      logs: logs.map((l) => ({
        id: l.id,
        channel: l.channel,
        status: l.status,
        providerMessageId: l.providerMessageId,
        error: l.error,
        attempts: l.attempts,
        templateUsed: l.templateUsed,
        lastAttemptAt: l.lastAttemptAt,
        createdAt: l.createdAt,
        sentAt: l.sentAt,
        draftId: l.draftId,
        doubtId: l.draft.doubtId,
        studentName: l.draft.doubt.student.name,
        question: l.draft.questionMessage?.body || l.draft.doubt.title,
        answer: finalText(l.draft as never),
        approvedAt: l.draft.decidedAt,
      })),
    });
  }),
);

// Retry a single channel's delivery (admin). Resets this log to PENDING and
// re-enqueues only its own channel job — never touches the other channel.
logsRouter.post(
  "/delivery-logs/:id/retry",
  asyncHandler(async (req, res) => {
    const log = await prisma.deliveryLog.findUnique({ where: { id: String(req.params.id) } });
    if (!log) throw notFound("Delivery log not found");
    if (DELIVERED.has(log.status)) throw badRequest("This channel has already been delivered.", "already_sent");
    if (log.channel === "WEBSITE") throw badRequest("Website delivery cannot be retried here.", "bad_channel");

    await prisma.deliveryLog.update({ where: { id: log.id }, data: { status: "PENDING", error: null } });
    if (log.channel === "EMAIL") await enqueue("sendEmail", { type: "answer", deliveryLogId: log.id }, { dedupeKey: `email:${log.id}` });
    if (log.channel === "WHATSAPP") await enqueue("deliverMessage", { whatsappDeliveryLogId: log.id }, { dedupeKey: `wa:${log.id}`, maxAttempts: 30 });
    await prisma.deliveryLog.update({ where: { id: log.id }, data: { status: "QUEUED" } });
    res.json({ ok: true });
  }),
);

logsRouter.get(
  "/audit",
  asyncHandler(async (req, res) => {
    const logs = await prisma.auditLog.findMany({
      orderBy: { createdAt: "desc" },
      take: 300,
      include: { actor: { select: { name: true, email: true, role: true } } },
    });
    res.json({ logs });
  }),
);
