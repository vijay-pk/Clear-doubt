import { env } from "../config/env.js";
import type { EmailMessage } from "./emailService.js";

const BRAND = "Adways Academy";

function layout(title: string, bodyHtml: string): string {
  return `<!doctype html><html><body style="margin:0;background:#f5f5f7;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;">
  <div style="max-width:520px;margin:0 auto;padding:32px 16px;">
    <div style="background:#fff;border-radius:18px;padding:32px;box-shadow:0 1px 3px rgba(0,0,0,.06);">
      <h1 style="font-size:20px;margin:0 0 16px;color:#1d1d1f;">${title}</h1>
      <div style="font-size:15px;line-height:1.6;color:#1d1d1f;">${bodyHtml}</div>
    </div>
    <p style="text-align:center;color:#86868b;font-size:12px;margin-top:20px;">${BRAND}</p>
  </div></body></html>`;
}

function button(href: string, label: string): string {
  return `<a href="${href}" style="display:inline-block;background:#0071e3;color:#fff;text-decoration:none;padding:12px 22px;border-radius:980px;font-weight:500;margin:12px 0;">${label}</a>`;
}

export function verificationEmail(to: string, name: string, token: string): EmailMessage {
  const link = `${env.APP_URL}/verify-email?token=${encodeURIComponent(token)}`;
  return {
    to,
    subject: `Verify your ${BRAND} account`,
    html: layout(
      "Confirm your email",
      `<p>Hi ${escapeHtml(name)},</p><p>Confirm your email to start asking doubts.</p>${button(link, "Verify email")}<p style="color:#86868b;font-size:13px;">This link expires in 24 hours. If you did not sign up, ignore this email.</p>`,
    ),
    text: `Hi ${name},\nVerify your email: ${link}\nThis link expires in 24 hours.`,
  };
}

export function passwordResetEmail(to: string, name: string, token: string): EmailMessage {
  const link = `${env.APP_URL}/reset-password?token=${encodeURIComponent(token)}`;
  return {
    to,
    subject: `Reset your ${BRAND} password`,
    html: layout(
      "Reset your password",
      `<p>Hi ${escapeHtml(name)},</p><p>Use the button below to set a new password.</p>${button(link, "Reset password")}<p style="color:#86868b;font-size:13px;">This link expires in 1 hour. If you did not request this, ignore this email.</p>`,
    ),
    text: `Hi ${name},\nReset your password: ${link}\nThis link expires in 1 hour.`,
  };
}

export function credentialEmail(
  to: string,
  name: string,
  tempPassword: string,
  expiryDate: string,
): EmailMessage {
  const loginUrl = env.APP_LOGIN_URL ?? `${env.APP_URL}/login`;
  const rows = [
    ["Email", escapeHtml(to)],
    ["Temporary password", escapeHtml(tempPassword)],
    ["Access expires on", escapeHtml(expiryDate)],
  ]
    .map(
      ([k, v]) =>
        `<tr><td style="padding:6px 0;color:#86868b;">${k}</td><td style="padding:6px 0;text-align:right;font-weight:600;">${v}</td></tr>`,
    )
    .join("");
  return {
    to,
    subject: `Your ${BRAND} Student Account Is Ready`,
    html: layout(
      "Your student account is ready",
      `<p>Hello ${escapeHtml(name)},</p>
       <p>Your account for ${BRAND}'s Doubt Clearing Platform has been created. Here are your login details:</p>
       <table style="width:100%;border-collapse:collapse;margin:12px 0;font-size:15px;">${rows}</table>
       ${button(loginUrl, "Log in")}
       <p style="background:#fff4e5;border-radius:12px;padding:12px 14px;color:#8a5a00;font-size:14px;">
         <strong>Important:</strong> You must change this temporary password immediately after your first login.
         You cannot access the student dashboard until you do.
       </p>
       <p style="color:#86868b;font-size:13px;">Keep your login details private. If you can't sign in, contact your course administrator.</p>`,
    ),
    text: `Hello ${name},\n\nYour ${BRAND} student account is ready.\n\nEmail: ${to}\nTemporary password: ${tempPassword}\nAccess expires on: ${expiryDate}\n\nLog in: ${loginUrl}\n\nIMPORTANT: Change your temporary password immediately after your first login. You cannot access the dashboard until you do.\n\nAdways Academy Team`,
  };
}

// New-doubt notification to the admin: student display name + a short summary of
// the question (no AI answer), with a link to the approval queue. All student-
// provided text is HTML-escaped. Carries no attachments/credentials.
export function newDoubtNotification(to: string, studentName: string, summary: string): EmailMessage {
  const link = `${env.APP_URL}/admin/queue`;
  const name = escapeHtml(studentName);
  const sum = escapeHtml(summary);
  return {
    to,
    subject: `You have received a new doubt from ${studentName}`,
    html: layout(
      "New doubt received",
      `<p>Hello,</p>
       <p>You have received a new doubt from <strong>${name}</strong>.</p>
       <p style="color:#86868b;margin-bottom:4px;">Doubt summary:</p>
       <blockquote style="margin:0 0 16px;padding:10px 14px;background:#f5f5f7;border-radius:12px;white-space:pre-wrap;">${sum}</blockquote>
       ${button(link, "Open admin dashboard")}
       <p style="color:#86868b;font-size:13px;">Please log in to review and respond.</p>`,
    ),
    text: `Hello,\n\nYou have received a new doubt from ${studentName}.\n\nDoubt Summary:\n${summary}\n\nPlease log in to the admin dashboard to review and respond.\n${link}\n\nRegards,\nAdways Academy`,
  };
}

// Short notification used when the full answer is delivered on WhatsApp. Carries
// no answer text — just tells the student to check WhatsApp.
export function answerReadyNotice(to: string, name: string): EmailMessage {
  return {
    to,
    subject: `Your question is answered`,
    html: layout(
      "Your question is answered",
      `<p>Hello ${escapeHtml(name)},</p>
       <p>Your question is answered.</p>
       <p>Please check your WhatsApp message for the complete answer.</p>
       <p style="color:#86868b;font-size:13px;margin-top:16px;">Regards,<br/>${BRAND} Team</p>`,
    ),
    text: `Hello ${name},\n\nYour question is answered.\nPlease check your WhatsApp message for the complete answer.\n\nRegards,\n${BRAND} Team`,
  };
}

export function answerEmail(to: string, name: string, question: string, answer: string): EmailMessage {
  const link = `${env.APP_URL}/chat`;
  return {
    to,
    subject: `Your doubt has been answered`,
    html: layout(
      "Your doubt has been answered",
      `<p>Hi ${escapeHtml(name)},</p><p style="color:#86868b;">You asked:</p><blockquote style="margin:0 0 16px;padding:10px 14px;background:#f5f5f7;border-radius:12px;">${escapeHtml(question)}</blockquote><p style="color:#86868b;">Answer:</p><div style="white-space:pre-wrap;">${escapeHtml(answer)}</div>${button(link, "Open chat")}`,
    ),
    text: `Hi ${name},\nYou asked: ${question}\n\nAnswer:\n${answer}\n\nOpen chat: ${link}`,
  };
}

// Internal escalation alert to the admin when a doubt is within 12h of its SLA
// deadline and still undelivered. Contains the student's name/email, the original
// question, submission time and deadline (IST). No credentials or secrets.
export function doubtEscalationEmail(
  to: string,
  d: { studentName: string; studentEmail: string; question: string; submittedIst: string; deadlineIst: string; queueUrl: string },
): EmailMessage {
  const rows = [
    ["Student name", escapeHtml(d.studentName)],
    ["Student email", escapeHtml(d.studentEmail)],
    ["Submitted at", escapeHtml(d.submittedIst)],
    ["Expected deadline", escapeHtml(d.deadlineIst)],
    ["Remaining time", "12 hours or less"],
    ["Status", "Pending admin response"],
  ]
    .map(([k, v]) => `<tr><td style="padding:6px 0;color:#86868b;">${k}</td><td style="padding:6px 0;text-align:right;font-weight:600;">${v}</td></tr>`)
    .join("");
  return {
    to,
    subject: `URGENT: Student Doubt Pending — ${d.studentName}`,
    html: layout(
      "Student doubt pending",
      `<p>Hello Admin,</p>
       <p>A student's doubt is still unanswered and is approaching its response deadline.</p>
       <table style="width:100%;border-collapse:collapse;margin:12px 0;font-size:15px;">${rows}</table>
       <p style="color:#86868b;margin-bottom:4px;">Question:</p>
       <blockquote style="margin:0 0 16px;padding:10px 14px;background:#f5f5f7;border-radius:12px;white-space:pre-wrap;">${escapeHtml(d.question)}</blockquote>
       ${button(d.queueUrl, "Open Approval Queue")}
       <p style="color:#86868b;font-size:13px;">Please review this question and send the answer before the deadline.</p>
       <p style="color:#86868b;font-size:13px;margin-top:16px;">Regards,<br/>${BRAND} Doubt Clearing System</p>`,
    ),
    text: `Hello Admin,\n\nA student's doubt is still unanswered and is approaching its response deadline.\n\nStudent Name: ${d.studentName}\nStudent Email: ${d.studentEmail}\nSubmitted At: ${d.submittedIst}\nExpected Response Deadline: ${d.deadlineIst}\nRemaining Time: 12 hours or less\nStatus: Pending Admin Response\n\nQuestion:\n${d.question}\n\nPlease review this question and send the answer before the deadline.\nOpen Approval Queue: ${d.queueUrl}\n\nRegards,\n${BRAND} Doubt Clearing System`,
  };
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}
