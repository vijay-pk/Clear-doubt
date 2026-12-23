import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { agent, resetDb, makeStudent, login, loginAsAdmin, runDueJobs, prisma } from "./helpers.js";
import { setCloudSender, CloudSendError } from "../src/messaging/whatsappCloud.js";
import { processCloudWebhook } from "../src/messaging/cloudWebhook.js";
import { getSettings, invalidateSettingsCache } from "../src/settings/settingsService.js";
import { setEmailProvider, type EmailMessage } from "../src/email/emailService.js";

// Turn on Cloud WhatsApp delivery for a test (provider + channel). Sends go
// through the injected test sender, never the Graph API.
async function enableWhatsApp() {
  const cur = await getSettings();
  const value = { ...cur, whatsappProvider: "cloud", defaultDeliveryChannels: ["WEBSITE", "EMAIL", "WHATSAPP"] } as object;
  await prisma.setting.upsert({ where: { key: "platform" }, create: { key: "platform", value }, update: { value } });
  invalidateSettingsCache();
}

// Record every Cloud API payload the app tries to send.
function mockCloud() {
  const calls: Record<string, unknown>[] = [];
  setCloudSender(async (p) => {
    calls.push(p);
    return { id: `wamid-${calls.length}` };
  });
  return calls;
}
function mockCloudBlocked() {
  setCloudSender(async () => {
    throw new CloudSendError("template not approved", true);
  });
}
function mockEmail() {
  const sent: EmailMessage[] = [];
  setEmailProvider({ async send(msg) { sent.push(msg); return { id: `mock-${sent.length}` }; } });
  return sent;
}

// Create a student (optionally with phone/consent/open window), post a doubt,
// and run jobs so a PENDING_APPROVAL draft exists.
async function doubtFrom(
  email: string,
  opts: { phone?: string | null; consent?: boolean; windowOpen?: boolean; body?: string },
) {
  const { user } = await makeStudent(email, true);
  await prisma.user.update({
    where: { id: user.id },
    data: {
      phone: opts.phone ?? null,
      whatsappConsent: Boolean(opts.consent),
      whatsappConsentAt: opts.consent ? new Date() : null,
      whatsappLastInboundAt: opts.windowOpen ? new Date() : null,
    },
  });
  const a = agent();
  const { csrf } = await login(a, email, "StudentPass1");
  const r = await a.post("/api/doubts").set("X-CSRF-Token", csrf).field("body", opts.body ?? "What is a marketing funnel?");
  await runDueJobs();
  const draft = await prisma.responseDraft.findFirstOrThrow({ where: { doubtId: r.body.doubt.id } });
  return { user, doubtId: r.body.doubt.id as string, draftId: draft.id };
}

async function approve(draftId: string, editedText?: string) {
  const admin = await loginAsAdmin();
  await admin.a.post(`/api/admin/drafts/${draftId}/approve`).set("X-CSRF-Token", admin.csrf).send(editedText ? { editedText } : {});
  await runDueJobs();
  return admin; // reuse this admin session; seeding a second one collides on email
}

const waLog = (draftId: string) => prisma.deliveryLog.findFirst({ where: { draftId, channel: "WHATSAPP" } });
const emailLog = (draftId: string) => prisma.deliveryLog.findFirst({ where: { draftId, channel: "EMAIL" } });

describe("WhatsApp + email delivery of approved answers", () => {
  beforeEach(resetDb);
  afterEach(() => setCloudSender(null));

  it("nothing is sent before approval", async () => {
    await enableWhatsApp();
    const { draftId } = await doubtFrom("pre@test.local", { phone: "+919876500001", consent: true });
    expect(await prisma.deliveryLog.count({ where: { draftId } })).toBe(0);
  });

  it("window closed → sends the approved template with question + exact answer, templateUsed=true", async () => {
    await enableWhatsApp();
    const calls = mockCloud();
    const { draftId } = await doubtFrom("tpl@test.local", { phone: "+919876500002", consent: true, windowOpen: false, body: "How do I price a course?" });
    await approve(draftId, "Price it by value, not cost.");

    expect(calls).toHaveLength(1);
    expect(calls[0]!.type).toBe("template");
    const params = (calls[0] as any).template.components[0].parameters.map((p: any) => p.text);
    expect(params[1]).toContain("price a course");
    expect(params[2]).toBe("Price it by value, not cost.");
    const log = await waLog(draftId);
    expect(log?.status).toBe("SENT");
    expect(log?.templateUsed).toBe(true);
    expect(log?.providerMessageId).toBe("wamid-1");
  });

  it("window open → sends free-form text, templateUsed=false", async () => {
    await enableWhatsApp();
    const calls = mockCloud();
    const { draftId } = await doubtFrom("win@test.local", { phone: "+919876500003", consent: true, windowOpen: true, body: "Explain CAC" });
    await approve(draftId, "CAC is cost to acquire a customer.");

    expect(calls[0]!.type).toBe("text");
    const body = (calls[0] as any).text.body as string;
    expect(body).toContain("Explain CAC");
    expect(body).toContain("CAC is cost to acquire a customer.");
    const log = await waLog(draftId);
    expect(log?.status).toBe("SENT");
    expect(log?.templateUsed).toBe(false);
  });

  it("student without consent → WhatsApp SKIPPED and the full answer email is sent", async () => {
    await enableWhatsApp();
    const calls = mockCloud();
    const emails = mockEmail();
    const { draftId } = await doubtFrom("noconsent@test.local", { phone: "+919876500004", consent: false });
    await approve(draftId, "Full answer here.");

    expect(calls).toHaveLength(0);
    const log = await waLog(draftId);
    expect(log?.status).toBe("SKIPPED");
    expect(log?.error).toMatch(/consent/i);
    const sent = emails.find((e) => e.subject === "Your doubt has been answered");
    expect(sent).toBeTruthy();
    expect(sent!.text).toContain("Full answer here.");
  });

  it("eligible student → short 'Your question is answered' email (answer only on WhatsApp)", async () => {
    await enableWhatsApp();
    mockCloud();
    const emails = mockEmail();
    const { draftId } = await doubtFrom("short@test.local", { phone: "+919876500005", consent: true });
    await approve(draftId, "Secret answer in WhatsApp only.");

    const note = emails.find((e) => e.subject === "Your question is answered");
    expect(note).toBeTruthy();
    expect(note!.text).not.toContain("Secret answer");
    expect(note!.text.toLowerCase()).toContain("whatsapp");
  });

  it("no phone → no WhatsApp channel, full answer email", async () => {
    await enableWhatsApp();
    const emails = mockEmail();
    const { draftId } = await doubtFrom("nophone@test.local", { phone: null, consent: false });
    await approve(draftId, "Answer by email.");

    expect(await waLog(draftId)).toBeNull();
    expect(emails.some((e) => e.subject === "Your doubt has been answered" && e.text.includes("Answer by email."))).toBe(true);
  });

  it("unapproved template → BLOCKED (no retry storm) and a full-answer fallback email is sent", async () => {
    await enableWhatsApp();
    mockCloudBlocked();
    const emails = mockEmail();
    const { draftId } = await doubtFrom("blocked@test.local", { phone: "+919876500006", consent: true });
    await approve(draftId, "Fallback answer.");

    const log = await waLog(draftId);
    expect(log?.status).toBe("BLOCKED");
    // The deliver job returned normally (no throw) — not left retrying.
    const waJob = await prisma.job.findFirst({ where: { type: "deliverMessage", dedupeKey: `wa:${log!.id}` } });
    expect(waJob?.status === "DONE" || waJob === null).toBe(true);
    expect(emails.some((e) => e.subject === "Your doubt has been answered" && e.text.includes("Fallback answer."))).toBe(true);
  });

  it("WhatsApp blocked does not prevent email; email mock does not affect WhatsApp", async () => {
    await enableWhatsApp();
    mockCloudBlocked();
    const { draftId } = await doubtFrom("iso@test.local", { phone: "+919876500007", consent: true });
    await approve(draftId, "Independent channels.");
    expect((await waLog(draftId))?.status).toBe("BLOCKED");
    expect((await emailLog(draftId))?.status).toBe("SENT");
  });

  it("delivery is idempotent — running jobs twice sends WhatsApp once", async () => {
    await enableWhatsApp();
    const calls = mockCloud();
    const { draftId } = await doubtFrom("idem@test.local", { phone: "+919876500008", consent: true });
    await approve(draftId, "Once only.");
    await runDueJobs();
    await runDueJobs();
    expect(calls).toHaveLength(1);
    expect(await prisma.deliveryLog.count({ where: { draftId, channel: "WHATSAPP" } })).toBe(1);
  });

  it("retry re-sends only the failed channel", async () => {
    await enableWhatsApp();
    mockCloudBlocked();
    const { draftId } = await doubtFrom("retry@test.local", { phone: "+919876500009", consent: true });
    const admin = await approve(draftId, "Retry answer.");
    const wa = await waLog(draftId);
    expect(wa?.status).toBe("BLOCKED");
    const emailBefore = await emailLog(draftId);
    expect(emailBefore?.status).toBe("SENT");

    // Template fixed; admin retries WhatsApp only.
    const calls = mockCloud();
    const res = await admin.a.post(`/api/admin/delivery-logs/${wa!.id}/retry`).set("X-CSRF-Token", admin.csrf).send({});
    expect(res.status).toBe(200);
    await runDueJobs();

    expect(calls).toHaveLength(1); // only WhatsApp re-sent
    expect((await waLog(draftId))?.status).toBe("SENT");
    const emailAfter = await emailLog(draftId);
    expect(emailAfter?.id).toBe(emailBefore?.id);
    expect(emailAfter?.attempts).toBe(emailBefore?.attempts); // email untouched
  });

  it("retry is refused once a channel is delivered", async () => {
    await enableWhatsApp();
    mockCloud();
    const { draftId } = await doubtFrom("done@test.local", { phone: "+919876500010", consent: true });
    const admin = await approve(draftId, "Delivered.");
    const wa = await waLog(draftId);
    expect(wa?.status).toBe("SENT");
    const res = await admin.a.post(`/api/admin/delivery-logs/${wa!.id}/retry`).set("X-CSRF-Token", admin.csrf).send({});
    expect(res.status).toBe(400);
  });

  it("the original question and approved answer are never mutated by delivery", async () => {
    await enableWhatsApp();
    mockCloud();
    const { draftId, doubtId } = await doubtFrom("immut@test.local", { phone: "+919876500011", consent: true, body: "Keep me intact" });
    const draftBefore = await prisma.responseDraft.findUniqueOrThrow({ where: { id: draftId } });
    await approve(draftId, "Approved text.");
    const draftAfter = await prisma.responseDraft.findUniqueOrThrow({ where: { id: draftId } });
    expect(draftAfter.answerText).toBe(draftBefore.answerText); // AI draft untouched
    expect(draftAfter.editedText).toBe("Approved text.");
    const q = await prisma.doubtMessage.findFirst({ where: { doubtId, sender: "STUDENT" } });
    expect(q?.body).toBe("Keep me intact");
  });

  describe("webhook status processing", () => {
    async function sentWhatsApp(email: string) {
      await enableWhatsApp();
      mockCloud();
      const { draftId, user } = await doubtFrom(email, { phone: "+919876500020", consent: true });
      await approve(draftId, "Status answer.");
      const log = await waLog(draftId);
      return { log: log!, user };
    }
    const statusEvent = (id: string, status: string) => ({
      entry: [{ changes: [{ value: { statuses: [{ id, status, recipient_id: "919876500020" }] } }] }],
    });

    it("advances SENT → delivered → read and ignores stale/duplicate events", async () => {
      const { log } = await sentWhatsApp("wh1@test.local");
      await processCloudWebhook(statusEvent(log.providerMessageId!, "delivered"));
      expect((await prisma.deliveryLog.findUniqueOrThrow({ where: { id: log.id } })).status).toBe("DELIVERED");
      await processCloudWebhook(statusEvent(log.providerMessageId!, "read"));
      expect((await prisma.deliveryLog.findUniqueOrThrow({ where: { id: log.id } })).status).toBe("READ");
      // Stale duplicate must not downgrade.
      await processCloudWebhook(statusEvent(log.providerMessageId!, "delivered"));
      expect((await prisma.deliveryLog.findUniqueOrThrow({ where: { id: log.id } })).status).toBe("READ");
    });

    it("records a failed delivery status", async () => {
      const { log } = await sentWhatsApp("wh2@test.local");
      await processCloudWebhook({
        entry: [{ changes: [{ value: { statuses: [{ id: log.providerMessageId, status: "failed", errors: [{ message: "undeliverable" }] }] } }] }],
      });
      const after = await prisma.deliveryLog.findUniqueOrThrow({ where: { id: log.id } });
      expect(after.status).toBe("FAILED");
      expect(after.error).toMatch(/undeliverable/);
    });

    it("inbound message opens the 24h window and creates no doubt", async () => {
      const { user } = await makeStudent("wh3@test.local", true);
      await prisma.user.update({ where: { id: user.id }, data: { phone: "+919876500099" } });
      const doubtsBefore = await prisma.doubt.count();
      await processCloudWebhook({ entry: [{ changes: [{ value: { messages: [{ from: "919876500099", id: "in-1", type: "text" }] } }] }] });
      const after = await prisma.user.findUniqueOrThrow({ where: { id: user.id } });
      expect(after.whatsappLastInboundAt).toBeTruthy();
      expect(await prisma.doubt.count()).toBe(doubtsBefore);
    });
  });
});
