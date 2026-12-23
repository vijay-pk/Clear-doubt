import { Router } from "express";
import { z } from "zod";
import { asyncHandler } from "../../http/helpers.js";
import { requireRole } from "../../middleware/authContext.js";
import { getSettings, updateSettings } from "../../settings/settingsService.js";
import { whatsappConfigured, verifyCloud, sendWhatsAppText, CloudSendError } from "../../messaging/whatsappCloud.js";
import { whatsappWeb } from "../../messaging/whatsappWeb.js";
import { env } from "../../config/env.js";
import { badRequest } from "../../lib/errors.js";

export const whatsappRouter = Router();

// Status (any admin). Never exposes tokens/keys — only state flags and the QR image.
whatsappRouter.get(
  "/whatsapp/status",
  asyncHandler(async (_req, res) => {
    const settings = await getSettings();
    const web = await whatsappWeb.status();
    res.json({
      provider: settings.whatsappProvider,
      whatsappWebRiskAck: settings.whatsappWebRiskAck,
      cloudConfigured: whatsappConfigured(),
      web, // { state, detail, qr (data URL or null), botId }
    });
  }),
);

// Cloud API diagnostics (any admin): config state, phone, template approval.
// Read-only; never exposes the token.
whatsappRouter.get(
  "/whatsapp/diagnostics",
  asyncHandler(async (_req, res) => {
    res.json({ ...(await verifyCloud()), testRecipientConfigured: Boolean(env.WHATSAPP_CLOUD_TEST_RECIPIENT) });
  }),
);

// Send a test WhatsApp message — ONLY to the configured admin test recipient,
// never a student number (super admin).
whatsappRouter.post(
  "/whatsapp/test",
  requireRole("SUPER_ADMIN"),
  asyncHandler(async (req, res) => {
    const { to } = z.object({ to: z.string().optional() }).parse(req.body ?? {});
    const recipient = env.WHATSAPP_CLOUD_TEST_RECIPIENT;
    if (!recipient) throw badRequest("Set WHATSAPP_CLOUD_TEST_RECIPIENT to an admin number first.", "no_test_recipient");
    if (to && to.replace(/\D/g, "") !== recipient.replace(/\D/g, ""))
      throw badRequest("Test messages can only go to the configured test recipient.", "bad_recipient");
    if (!whatsappConfigured()) throw badRequest("WhatsApp Cloud API is not configured.", "not_configured");
    try {
      const r = await sendWhatsAppText(recipient, "Adways Academy: WhatsApp Cloud API test message. If you received this, delivery is working.");
      res.json({ ok: true, id: r.id });
    } catch (err) {
      const msg = err instanceof CloudSendError ? err.message : err instanceof Error ? err.message : String(err);
      throw badRequest(msg.slice(0, 300), "test_failed");
    }
  }),
);

// Choose the sending backend (super admin).
whatsappRouter.post(
  "/whatsapp/provider",
  requireRole("SUPER_ADMIN"),
  asyncHandler(async (req, res) => {
    const { provider } = z.object({ provider: z.enum(["none", "cloud", "web"]) }).parse(req.body);
    const settings = await updateSettings({ whatsappProvider: provider }, req.user!.id);
    res.json({ provider: settings.whatsappProvider });
  }),
);

// Acknowledge the unofficial-automation ban risk (required before WhatsApp Web).
whatsappRouter.post(
  "/whatsapp/ack-risk",
  requireRole("SUPER_ADMIN"),
  asyncHandler(async (req, res) => {
    const { ack } = z.object({ ack: z.boolean() }).parse(req.body);
    const settings = await updateSettings({ whatsappWebRiskAck: ack }, req.user!.id);
    res.json({ whatsappWebRiskAck: settings.whatsappWebRiskAck });
  }),
);

// Start WhatsApp Web and surface a QR to scan (super admin).
whatsappRouter.post(
  "/whatsapp/web/connect",
  requireRole("SUPER_ADMIN"),
  asyncHandler(async (_req, res) => {
    const settings = await getSettings();
    if (!settings.whatsappWebRiskAck) throw badRequest("Acknowledge the WhatsApp Web risk first.", "risk_not_ack");
    await whatsappWeb.connect();
    res.json({ web: await whatsappWeb.status() });
  }),
);

whatsappRouter.post(
  "/whatsapp/web/logout",
  requireRole("SUPER_ADMIN"),
  asyncHandler(async (_req, res) => {
    await whatsappWeb.logout();
    res.json({ web: await whatsappWeb.status() });
  }),
);
