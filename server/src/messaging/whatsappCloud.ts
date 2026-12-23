import { createHmac, timingSafeEqual } from "node:crypto";
import { env } from "../config/env.js";
import { logger } from "../lib/logger.js";

const GRAPH = `https://graph.facebook.com/${env.WHATSAPP_CLOUD_API_VERSION}`;

export function whatsappConfigured(): boolean {
  return Boolean(env.WHATSAPP_ENABLED && env.WHATSAPP_CLOUD_TOKEN && env.WHATSAPP_PHONE_NUMBER_ID);
}

// Error from a Cloud API send. `blocked` marks a permanent failure that must not
// be retried (e.g. the template is not approved); the caller marks the delivery
// BLOCKED and lets an admin retry once the template is fixed.
export class CloudSendError extends Error {
  blocked: boolean;
  constructor(message: string, blocked = false) {
    super(message);
    this.name = "CloudSendError";
    this.blocked = blocked;
  }
}

// --- Test seam -------------------------------------------------------------
// Mirrors setEmailProvider: tests inject a fake sender so no request reaches
// graph.facebook.com. The default posts to the Graph API.
export type CloudSender = (payload: Record<string, unknown>) => Promise<{ id: string }>;

const graphSender: CloudSender = async (payload) => {
  if (!whatsappConfigured()) throw new CloudSendError("WhatsApp Cloud API is not configured");
  const res = await fetch(`${GRAPH}/${env.WHATSAPP_PHONE_NUMBER_ID}/messages`, {
    method: "POST",
    headers: { Authorization: `Bearer ${env.WHATSAPP_CLOUD_TOKEN}`, "Content-Type": "application/json" },
    body: JSON.stringify({ messaging_product: "whatsapp", recipient_type: "individual", ...payload }),
  });
  if (!res.ok) {
    const text = await res.text();
    throw new CloudSendError(`WhatsApp send failed (${res.status}): ${text}`.slice(0, 480), isTemplateError(text));
  }
  const data = (await res.json()) as { messages?: Array<{ id: string }> };
  const id = data.messages?.[0]?.id;
  if (!id) throw new CloudSendError("WhatsApp send returned no message id");
  return { id };
};

let sender: CloudSender = graphSender;
export function setCloudSender(fn: CloudSender | null): void {
  sender = fn ?? graphSender;
}

// Graph error codes/text that mean the message template is missing, not approved,
// paused or malformed — a permanent block until the template is fixed/approved.
function isTemplateError(body: string): boolean {
  const m = /"code"\s*:\s*(\d+)/.exec(body);
  const code = m ? Number(m[1]) : 0;
  const templateCodes = [132000, 132001, 132005, 132007, 132012, 132015, 132016, 132068, 132069];
  return templateCodes.includes(code) || /template/i.test(body);
}

// WhatsApp template body parameters cannot contain newlines, tabs, or 4+
// consecutive spaces, and have a practical length cap. Collapse and trim,
// reporting whether anything had to be cut so the caller can flag the admin.
function sanitizeParam(text: string, max: number): { value: string; truncated: boolean } {
  const clean = (text ?? "").replace(/[\r\n\t]+/g, " ").replace(/ {2,}/g, " ").trim();
  if (clean.length <= max) return { value: clean || "—", truncated: false };
  return { value: `${clean.slice(0, max - 1).trimEnd()}…`, truncated: true };
}

// Send a free-form text message. Only valid inside the 24h customer-service
// window; outside it use sendWhatsAppTemplate.
export async function sendWhatsAppText(to: string, body: string): Promise<{ id: string }> {
  return sender({ to, type: "text", text: { body: body.slice(0, 4096), preview_url: false } });
}

// Send the approved utility template (used when the 24h window is closed).
// Body params map to {{1}}=name, {{2}}=question, {{3}}=answer.
export async function sendWhatsAppTemplate(
  to: string,
  vars: { name: string; question: string; answer: string },
): Promise<{ id: string; truncated: boolean }> {
  const name = sanitizeParam(vars.name, 100);
  const question = sanitizeParam(vars.question, 400);
  const answer = sanitizeParam(vars.answer, 900);
  const res = await sender({
    to,
    type: "template",
    template: {
      name: env.WHATSAPP_TEMPLATE_NAME,
      language: { code: env.WHATSAPP_TEMPLATE_LANG },
      components: [
        {
          type: "body",
          parameters: [
            { type: "text", text: name.value },
            { type: "text", text: question.value },
            { type: "text", text: answer.value },
          ],
        },
      ],
    },
  });
  return { id: res.id, truncated: name.truncated || question.truncated || answer.truncated };
}

// --- Diagnostics (read-only) ----------------------------------------------
export type TemplateStatus = "APPROVED" | "PENDING" | "REJECTED" | "MISSING" | "UNKNOWN";
export interface CloudDiagnostics {
  configured: boolean;
  reachable: boolean;
  phone?: string;
  wabaId?: string;
  templateName: string;
  templateStatus: TemplateStatus;
  error?: string;
}

type CloudVerifier = () => Promise<CloudDiagnostics>;

const graphVerifier: CloudVerifier = async () => {
  const base: CloudDiagnostics = {
    configured: whatsappConfigured(),
    reachable: false,
    wabaId: env.WHATSAPP_CLOUD_BUSINESS_ACCOUNT_ID,
    templateName: env.WHATSAPP_TEMPLATE_NAME,
    templateStatus: "UNKNOWN",
  };
  if (!whatsappConfigured()) return { ...base, error: "WhatsApp Cloud API is not configured." };
  const auth = { Authorization: `Bearer ${env.WHATSAPP_CLOUD_TOKEN}` };
  try {
    const pRes = await fetch(`${GRAPH}/${env.WHATSAPP_PHONE_NUMBER_ID}?fields=display_phone_number,verified_name`, { headers: auth });
    const pData = (await pRes.json()) as { display_phone_number?: string; verified_name?: string; error?: { message?: string; code?: number } };
    if (!pRes.ok) {
      const code = pData.error?.code;
      const msg = code === 190 ? "Access token is invalid or expired — generate a new token." : pData.error?.message || `Graph error ${pRes.status}`;
      return { ...base, error: msg };
    }
    base.reachable = true;
    base.phone = pData.display_phone_number;
    if (!env.WHATSAPP_CLOUD_BUSINESS_ACCOUNT_ID) {
      return { ...base, error: "Set WHATSAPP_CLOUD_BUSINESS_ACCOUNT_ID to check template approval." };
    }
    const tRes = await fetch(
      `${GRAPH}/${env.WHATSAPP_CLOUD_BUSINESS_ACCOUNT_ID}/message_templates?name=${encodeURIComponent(env.WHATSAPP_TEMPLATE_NAME)}`,
      { headers: auth },
    );
    const tData = (await tRes.json()) as { data?: Array<{ name: string; status: string }>; error?: { message?: string } };
    if (!tRes.ok) return { ...base, error: tData.error?.message || `Template lookup failed (${tRes.status})` };
    const tpl = tData.data?.find((t) => t.name === env.WHATSAPP_TEMPLATE_NAME);
    base.templateStatus = tpl ? (tpl.status as TemplateStatus) : "MISSING";
    return base;
  } catch (err) {
    return { ...base, error: (err instanceof Error ? err.message : String(err)).slice(0, 300) };
  }
};

let verifier: CloudVerifier = graphVerifier;
export function setCloudVerifier(fn: CloudVerifier | null): void {
  verifier = fn ?? graphVerifier;
}
export async function verifyCloud(): Promise<CloudDiagnostics> {
  return verifier();
}

// Verify the X-Hub-Signature-256 header against the raw request body.
export function verifyWebhookSignature(rawBody: Buffer, signatureHeader: string | undefined): boolean {
  if (!env.WHATSAPP_APP_SECRET || !signatureHeader) return false;
  const expected = "sha256=" + createHmac("sha256", env.WHATSAPP_APP_SECRET).update(rawBody).digest("hex");
  const a = Buffer.from(expected);
  const b = Buffer.from(signatureHeader);
  if (a.length !== b.length) return false;
  try {
    return timingSafeEqual(a, b);
  } catch {
    return false;
  }
}

// GET webhook verification handshake (Meta sends hub.challenge).
export function verifyWebhookChallenge(mode: string, token: string): boolean {
  const ok = mode === "subscribe" && token === env.WHATSAPP_VERIFY_TOKEN && Boolean(env.WHATSAPP_VERIFY_TOKEN);
  if (!ok) logger.warn("whatsapp webhook verify failed");
  return ok;
}
