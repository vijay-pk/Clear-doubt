import { prisma } from "../../db/prisma.js";
import { getEmailProvider } from "../../email/emailService.js";
import { answerEmail, answerReadyNotice, verificationEmail, passwordResetEmail, credentialEmail, newDoubtNotification, doubtEscalationEmail } from "../../email/templates.js";
import { env } from "../../config/env.js";
import { getSettings, parseNotifyRecipients } from "../../settings/settingsService.js";
import { finalText } from "../../responses/approvalService.js";
import { whatsappEnabled } from "../../messaging/whatsappSend.js";

type Payload =
  | { type: "answer"; deliveryLogId: string }
  | { type: "answerFull"; draftId: string } // fallback: full answer when WhatsApp was blocked
  | { type: "verify"; userId: string; token: string }
  | { type: "reset"; userId: string; token: string }
  | { type: "credential"; userId: string }
  | { type: "newMessageNotify"; messageId: string }
  | { type: "escalation"; doubtId: string };

// Lightweight doubt summary for the notification — no AI call. Short questions are
// used as-is; long ones are trimmed to the first ~2 sentences (meaning preserved,
// nothing invented). Image-only doubts get a fixed line. Works for any language.
export function doubtSummary(body: string, hasAttachment: boolean): string {
  const t = (body ?? "").trim();
  if (t === "" || t === "(photo question)") {
    return hasAttachment ? "A student has submitted a doubt with an attachment." : "A student has submitted a doubt.";
  }
  if (t.length <= 220) return t;
  const sentences = t.split(/(?<=[.!?।॥])\s+/).filter(Boolean);
  let s = sentences.slice(0, 2).join(" ");
  if (!s || s.length > 300) s = t.slice(0, 300);
  return `${s.trimEnd()}…`;
}

const fmtDate = (d: Date | null) =>
  d ? new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }).format(d) : "—";

// "30 December 2026 · 03:00 PM IST" — matches the admin/student IST display style.
const fmtDateTimeIst = (d: Date | null): string => {
  if (!d) return "—";
  const date = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "Asia/Kolkata" }).format(d);
  const time = new Intl.DateTimeFormat("en-US", { hour: "2-digit", minute: "2-digit", hour12: true, timeZone: "Asia/Kolkata" }).format(d);
  return `${date} · ${time} IST`;
};

export async function sendEmail(payloadRaw: unknown): Promise<void> {
  const payload = payloadRaw as Payload;

  // New-message ping to the admin's configured address. Settings are read here
  // (send time) so toggling off or changing the recipient takes effect at once.
  // Carries no student/question detail.
  if (payload.type === "newMessageNotify") {
    const { newMessageNotifyEnabled, newMessageNotifyEmail } = await getSettings();
    if (!newMessageNotifyEnabled) return;
    const recipients = parseNotifyRecipients(newMessageNotifyEmail);
    if (!recipients.length) return;
    const msg = await prisma.doubtMessage.findUnique({
      where: { id: payload.messageId },
      include: { attachments: { select: { id: true } }, doubt: { include: { student: { select: { name: true } } } } },
    });
    const studentName = msg?.doubt.student.name?.trim() || "A student";
    const summary = doubtSummary(msg?.body ?? "", (msg?.attachments.length ?? 0) > 0);
    for (const to of recipients) await getEmailProvider().send(newDoubtNotification(to, studentName, summary));
    return;
  }

  // One-time SLA escalation alert to the admin. The claim (escalationTriggeredAt)
  // was set by slaSweep; here we send and record the outcome. Re-check deliveredAt
  // so a doubt answered between claim and send is not escalated.
  if (payload.type === "escalation") {
    const doubt = await prisma.doubt.findUnique({
      where: { id: payload.doubtId },
      include: {
        student: { select: { name: true, email: true } },
        messages: { where: { sender: "STUDENT" }, orderBy: { createdAt: "asc" }, take: 1 },
      },
    });
    if (!doubt) return;
    if (doubt.deliveredAt) {
      // Answered in the meantime — cancel silently, no reminder.
      await prisma.doubt.update({ where: { id: doubt.id }, data: { escalationEmailStatus: null } });
      return;
    }
    const { escalationRecipient } = await getSettings();
    if (!escalationRecipient) return;
    const message = doubtEscalationEmail(escalationRecipient, {
      studentName: doubt.student.name?.trim() || "A student",
      studentEmail: doubt.student.email,
      question: doubt.messages[0]?.body ?? "(no question text)",
      submittedIst: fmtDateTimeIst(doubt.createdAt),
      deadlineIst: fmtDateTimeIst(doubt.responseDeadlineAt),
      queueUrl: `${env.APP_URL}/admin/queue`,
    });
    try {
      const res = await getEmailProvider().send(message);
      await prisma.doubt.update({
        where: { id: doubt.id },
        data: { escalationEmailStatus: "SENT", escalationEmailMessageId: res.id ?? null, escalationError: null, escalationAttempts: { increment: 1 } },
      });
    } catch (err) {
      await prisma.doubt.update({
        where: { id: doubt.id },
        data: { escalationEmailStatus: "FAILED", escalationError: (err instanceof Error ? err.message : String(err)).slice(0, 500), escalationAttempts: { increment: 1 } },
      });
      throw err; // retry with backoff
    }
    return;
  }

  // Fallback full-answer email: the student was sent a short "check WhatsApp"
  // note but WhatsApp delivery was blocked, so send the complete answer by email.
  if (payload.type === "answerFull") {
    const draft = await prisma.responseDraft.findUnique({
      where: { id: payload.draftId },
      include: { doubt: { include: { student: true, messages: { where: { sender: "STUDENT" }, orderBy: { createdAt: "desc" }, take: 1 } } } },
    });
    if (!draft?.doubt.student.email) return;
    const question = draft.doubt.messages[0]?.body ?? "your question";
    await getEmailProvider().send(answerEmail(draft.doubt.student.email, draft.doubt.student.name, question, finalText(draft)));
    return;
  }

  if (payload.type === "verify" || payload.type === "reset") {
    const user = await prisma.user.findUnique({ where: { id: payload.userId } });
    if (!user) return;
    const msg =
      payload.type === "verify"
        ? verificationEmail(user.email, user.name, payload.token)
        : passwordResetEmail(user.email, user.name, payload.token);
    await getEmailProvider().send(msg);
    return;
  }

  // Student credential (welcome) email. The temp password is read from settings at
  // send time — never stored in the job payload or logged.
  if (payload.type === "credential") {
    const user = await prisma.user.findUnique({ where: { id: payload.userId } });
    if (!user || user.role !== "STUDENT") return;
    const { studentTempPassword } = await getSettings();
    try {
      const res = await getEmailProvider().send(
        credentialEmail(user.email, user.name, studentTempPassword, fmtDate(user.accessExpiresAt)),
      );
      await prisma.user.update({
        where: { id: user.id },
        data: { credentialEmailStatus: "SENT", credentialEmailSentAt: new Date(), credentialEmailMessageId: res.id ?? null },
      });
    } catch (err) {
      await prisma.user.update({ where: { id: user.id }, data: { credentialEmailStatus: "FAILED" } });
      throw err; // retry with backoff
    }
    return;
  }

  // Answer delivery via DeliveryLog (retry-safe, idempotent).
  const log = await prisma.deliveryLog.findUnique({ where: { id: payload.deliveryLogId } });
  if (!log || log.status === "SENT") return;

  const draft = await prisma.responseDraft.findUnique({
    where: { id: log.draftId },
    include: { doubt: { include: { student: true, messages: { where: { sender: "STUDENT" }, orderBy: { createdAt: "desc" }, take: 1 } } } },
  });
  if (!draft) return;
  const student = draft.doubt.student;
  const question = draft.doubt.messages[0]?.body ?? "your question";

  // When WhatsApp carries the full answer, the email is just a short "check
  // WhatsApp" note. Otherwise (no number / no consent / WhatsApp off) the email
  // carries the full answer so the student always receives it somewhere.
  const settings = await getSettings();
  const whatsappEligible =
    settings.defaultDeliveryChannels.includes("WHATSAPP") &&
    whatsappEnabled(settings) &&
    Boolean(student.phone) &&
    student.whatsappConsent;
  const message = whatsappEligible
    ? answerReadyNotice(student.email, student.name)
    : answerEmail(student.email, student.name, question, finalText(draft));

  await prisma.deliveryLog.update({ where: { id: log.id }, data: { status: "SENDING", attempts: { increment: 1 } } });
  try {
    const res = await getEmailProvider().send(message);
    await prisma.deliveryLog.update({
      where: { id: log.id },
      data: { status: "SENT", sentAt: new Date(), providerMessageId: res.id ?? null, error: null },
    });
  } catch (err) {
    await prisma.deliveryLog.update({
      where: { id: log.id },
      data: { status: "FAILED", error: (err instanceof Error ? err.message : String(err)).slice(0, 500) },
    });
    throw err; // let the job queue retry with backoff
  }
}
