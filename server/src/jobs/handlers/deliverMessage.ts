import { prisma } from "../../db/prisma.js";
import { deliverDraft } from "../../responses/deliveryService.js";
import { enqueue } from "../queue.js";
import { finalText } from "../../responses/approvalService.js";
import { sendApprovedAnswer } from "../../messaging/whatsappSend.js";
import { NotOnWhatsAppError } from "../../messaging/whatsappWeb.js";
import { CloudSendError } from "../../messaging/whatsappCloud.js";
import { formatWhatsAppAnswer } from "../../messaging/whatsappFormat.js";
import { isWindowOpen } from "../../messaging/whatsappWindow.js";
import { getSettings } from "../../settings/settingsService.js";

type Payload = { draftId: string } | { whatsappDeliveryLogId: string };

// Statuses that mean the WhatsApp message already went out — never re-send.
const DONE = new Set(["SENT", "DELIVERED", "READ"]);

export async function deliverMessage(payloadRaw: unknown): Promise<void> {
  const payload = payloadRaw as Payload;

  if ("draftId" in payload) {
    await deliverDraft(payload.draftId);
    return;
  }

  // WhatsApp channel send for a specific DeliveryLog.
  const log = await prisma.deliveryLog.findUnique({ where: { id: payload.whatsappDeliveryLogId } });
  if (!log || DONE.has(log.status)) return;
  const draft = await prisma.responseDraft.findUnique({
    where: { id: log.draftId },
    include: { doubt: { include: { student: true } }, questionMessage: true },
  });
  if (!draft) return;
  const student = draft.doubt.student;

  // Gates (no throw → the email channel is unaffected).
  if (!student.phone) {
    await prisma.deliveryLog.update({ where: { id: log.id }, data: { status: "SKIPPED", error: "no phone on file" } });
    return;
  }
  if (!student.whatsappConsent) {
    await prisma.deliveryLog.update({ where: { id: log.id }, data: { status: "SKIPPED", error: "no WhatsApp consent" } });
    return;
  }

  await prisma.deliveryLog.update({
    where: { id: log.id },
    data: { status: "SENDING", attempts: { increment: 1 }, lastAttemptAt: new Date() },
  });
  try {
    const settings = await getSettings();
    const question = draft.questionMessage?.body || draft.doubt.title;
    const answer = finalText(draft);
    const windowOpen = await isWindowOpen(student.id);
    const freeForm = formatWhatsAppAnswer({ name: student.name, question, answer, isClarification: draft.isClarification });
    const res = await sendApprovedAnswer(
      student.phone,
      { name: student.name, question, answer, freeFormText: freeForm.text },
      windowOpen,
      settings,
    );
    const truncated = res.truncated || (!res.templateUsed && freeForm.truncated);
    await prisma.deliveryLog.update({
      where: { id: log.id },
      data: {
        status: "SENT",
        sentAt: new Date(),
        providerMessageId: res.id,
        templateUsed: res.templateUsed,
        error: truncated ? "Note: the answer was shortened to fit WhatsApp's length limit." : null,
      },
    });
  } catch (err) {
    // Template not approved / blocked by WhatsApp — permanent until an admin
    // retries after fixing the template. Do NOT throw (no retry storm).
    if (err instanceof CloudSendError && err.blocked) {
      await prisma.deliveryLog.update({ where: { id: log.id }, data: { status: "BLOCKED", error: err.message.slice(0, 500) } });
      // Student can't get WhatsApp — send the full answer by email so they still receive it.
      await enqueue("sendEmail", { type: "answerFull", draftId: draft.id }, { dedupeKey: `emailfull:${draft.id}` });
      return;
    }
    // The number has no WhatsApp account — permanent, no retry.
    if (err instanceof NotOnWhatsAppError) {
      await prisma.deliveryLog.update({ where: { id: log.id }, data: { status: "SKIPPED", error: err.message } });
      return;
    }
    await prisma.deliveryLog.update({
      where: { id: log.id },
      data: { status: "FAILED", error: (err instanceof Error ? err.message : String(err)).slice(0, 500) },
    });
    throw err; // transient — let the job queue retry with backoff
  }
}
