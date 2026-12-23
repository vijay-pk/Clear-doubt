import type { PlatformSettings } from "../settings/settingsService.js";
import { sendWhatsAppText, sendWhatsAppTemplate, whatsappConfigured } from "./whatsappCloud.js";
import { whatsappWeb } from "./whatsappWeb.js";

// Is a WhatsApp backend ready to send under the current settings?
export function whatsappReady(settings: PlatformSettings): boolean {
  if (settings.whatsappProvider === "cloud") return whatsappConfigured();
  if (settings.whatsappProvider === "web") return settings.whatsappWebRiskAck && whatsappWeb.isConnected();
  return false;
}

// Is a WhatsApp backend set up (even if WhatsApp Web is momentarily reconnecting)?
// Used to decide whether an approved answer should be queued for WhatsApp: the
// send job retries until the connection is back, so a brief disconnect never
// silently drops the message.
export function whatsappEnabled(settings: PlatformSettings): boolean {
  if (settings.whatsappProvider === "cloud") return whatsappConfigured();
  if (settings.whatsappProvider === "web") return settings.whatsappWebRiskAck;
  return false;
}

// Send via the configured provider. Throws if none is ready (caller logs/ retries).
export async function sendWhatsApp(
  phoneE164: string,
  text: string,
  settings: PlatformSettings,
): Promise<{ id: string }> {
  if (settings.whatsappProvider === "cloud") return sendWhatsAppText(phoneE164, text);
  if (settings.whatsappProvider === "web") return whatsappWeb.sendText(phoneE164, text);
  throw new Error("No WhatsApp provider configured");
}

// Deliver an approved answer, choosing text (24h window open) vs the approved
// template (window closed) for the Cloud API. WhatsApp Web has no templates, so
// it always sends free-form text. Returns which path was used + any truncation.
export async function sendApprovedAnswer(
  phoneE164: string,
  opts: { name: string; question: string; answer: string; freeFormText: string },
  windowOpen: boolean,
  settings: PlatformSettings,
): Promise<{ id: string; templateUsed: boolean; truncated: boolean }> {
  if (settings.whatsappProvider === "web") {
    const res = await whatsappWeb.sendText(phoneE164, opts.freeFormText);
    return { id: res.id, templateUsed: false, truncated: false };
  }
  if (settings.whatsappProvider === "cloud") {
    if (windowOpen) {
      const res = await sendWhatsAppText(phoneE164, opts.freeFormText);
      return { id: res.id, templateUsed: false, truncated: false };
    }
    const res = await sendWhatsAppTemplate(phoneE164, { name: opts.name, question: opts.question, answer: opts.answer });
    return { id: res.id, templateUsed: true, truncated: res.truncated };
  }
  throw new Error("No WhatsApp provider configured");
}
