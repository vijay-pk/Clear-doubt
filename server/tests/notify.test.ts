import { describe, it, expect, beforeEach } from "vitest";
import { agent, login, makeStudent, loginAsAdmin, resetDb, runDueJobs, prisma } from "./helpers.js";
import { setEmailProvider, type EmailMessage } from "../src/email/emailService.js";
import { updateSettings, invalidateSettingsCache } from "../src/settings/settingsService.js";

const NOTIFY_SUBJECT = "You have received a new doubt in Adways doubt clearing platform";

function mockEmail() {
  const sent: EmailMessage[] = [];
  setEmailProvider({
    async send(msg) {
      sent.push(msg);
      return { id: `mock-${sent.length}` };
    },
  });
  return sent;
}

async function enableNotify(email = "notify@test.local") {
  await updateSettings({ newMessageNotifyEnabled: true, newMessageNotifyEmail: email }, "system");
}

async function studentAgent(email = "stu@test.local") {
  await makeStudent(email, true);
  const a = agent();
  const { csrf } = await login(a, email, "StudentPass1");
  return { a, csrf };
}

describe("new-message email notification", () => {
  beforeEach(async () => {
    await resetDb();
    invalidateSettingsCache();
  });

  it("sends one detail-free notification when a student posts a new doubt", async () => {
    const sent = mockEmail();
    await enableNotify();
    const { a, csrf } = await studentAgent("n1@test.local");
    const res = await a.post("/api/doubts").set("X-CSRF-Token", csrf).field("body", "What is CPM in advertising?");
    expect(res.status).toBe(201);

    const jobs = await prisma.job.findMany({ where: { type: "sendEmail" } });
    const notifyJobs = jobs.filter((j) => (j.payload as { type?: string }).type === "newMessageNotify");
    expect(notifyJobs).toHaveLength(1);
    expect(notifyJobs[0]!.dedupeKey).toMatch(/^notify:/);

    await runDueJobs();
    const notes = sent.filter((m) => m.subject === NOTIFY_SUBJECT);
    expect(notes).toHaveLength(1);
    expect(notes[0]!.to).toBe("notify@test.local");
    expect(notes[0]!.text).toBe("You have received a new doubt in Adways doubt clearing platform.");
    // no student/question detail leaks
    expect(JSON.stringify(notes[0])).not.toContain("CPM");
  });

  it("notifies every address when multiple recipients are configured", async () => {
    const sent = mockEmail();
    await enableNotify("one@test.local, two@test.local");
    const { a, csrf } = await studentAgent("nm@test.local");
    await a.post("/api/doubts").set("X-CSRF-Token", csrf).field("body", "multi");
    await runDueJobs();
    const notes = sent.filter((m) => m.subject === NOTIFY_SUBJECT);
    expect(notes.map((m) => m.to).sort()).toEqual(["one@test.local", "two@test.local"]);
  });

  it("sends nothing when notifications are disabled", async () => {
    const sent = mockEmail(); // defaults: disabled, no recipient
    const { a, csrf } = await studentAgent("n2@test.local");
    await a.post("/api/doubts").set("X-CSRF-Token", csrf).field("body", "disabled test");
    await runDueJobs();
    expect(sent.filter((m) => m.subject === NOTIFY_SUBJECT)).toHaveLength(0);
  });

  it("notifies on a student follow-up message too", async () => {
    const sent = mockEmail();
    await enableNotify();
    const { a, csrf } = await studentAgent("n3@test.local");
    const created = await a.post("/api/doubts").set("X-CSRF-Token", csrf).field("body", "first");
    const doubtId = created.body.doubt.id;
    await a.post(`/api/doubts/${doubtId}/messages`).set("X-CSRF-Token", csrf).field("body", "a follow-up");
    await runDueJobs();
    expect(sent.filter((m) => m.subject === NOTIFY_SUBJECT)).toHaveLength(2);
  });

  it("is idempotent — running jobs twice sends one notification per message", async () => {
    const sent = mockEmail();
    await enableNotify();
    const { a, csrf } = await studentAgent("n4@test.local");
    await a.post("/api/doubts").set("X-CSRF-Token", csrf).field("body", "idempotent");
    await runDueJobs();
    await runDueJobs();
    expect(sent.filter((m) => m.subject === NOTIFY_SUBJECT)).toHaveLength(1);
  });

  it("the test-email endpoint sends the notification and creates no doubt/draft", async () => {
    const sent = mockEmail();
    await enableNotify("test-addr@test.local");
    const { a, csrf } = await loginAsAdmin();
    const res = await a.post("/api/admin/settings/test-notify").set("X-CSRF-Token", csrf).send({});
    expect(res.status).toBe(200);
    const note = sent.find((m) => m.subject === NOTIFY_SUBJECT);
    expect(note?.to).toBe("test-addr@test.local");
    expect(await prisma.doubt.count()).toBe(0);
    expect(await prisma.responseDraft.count()).toBe(0);
  });

  it("test-email with no recipient configured returns 400", async () => {
    mockEmail();
    const { a, csrf } = await loginAsAdmin();
    const res = await a.post("/api/admin/settings/test-notify").set("X-CSRF-Token", csrf).send({});
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe("no_recipient");
  });

  it("changing the recipient sends the next notification to the new address", async () => {
    const sent = mockEmail();
    await enableNotify("first@test.local");
    const { a, csrf } = await studentAgent("n5@test.local");
    await a.post("/api/doubts").set("X-CSRF-Token", csrf).field("body", "one");
    await runDueJobs();

    await updateSettings({ newMessageNotifyEmail: "second@test.local" }, "system");
    await a.post("/api/doubts").set("X-CSRF-Token", csrf).field("body", "two");
    await runDueJobs();

    const notes = sent.filter((m) => m.subject === NOTIFY_SUBJECT);
    expect(notes.map((m) => m.to)).toEqual(["first@test.local", "second@test.local"]);
  });
});
