import { describe, it, expect, beforeEach } from "vitest";
import { agent, login, makeStudent, loginAsAdmin, resetDb, runDueJobs, prisma } from "./helpers.js";
import { setEmailProvider, type EmailMessage } from "../src/email/emailService.js";
import { doubtSummary } from "../src/jobs/handlers/sendEmail.js";
import { updateSettings, invalidateSettingsCache } from "../src/settings/settingsService.js";

const isNotify = (m: EmailMessage) => m.subject.startsWith("You have received a new doubt from");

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

describe("doubtSummary (lightweight, no AI)", () => {
  it("uses a short question as-is", () => {
    expect(doubtSummary("What is CPM?", false)).toBe("What is CPM?");
  });
  it("trims a long question to ~2 sentences with an ellipsis", () => {
    const long = "First sentence about advertising metrics. Second sentence with more detail here. " + "x".repeat(400);
    const out = doubtSummary(long, false);
    expect(out.length).toBeLessThan(long.length);
    expect(out.endsWith("…")).toBe(true);
    expect(out.startsWith("First sentence")).toBe(true);
  });
  it("passes Malayalam text through unchanged when short", () => {
    const ml = "സിപിഎം എന്താണ്?";
    expect(doubtSummary(ml, false)).toBe(ml);
  });
  it("uses a fixed line for an attachment-only doubt", () => {
    expect(doubtSummary("(photo question)", true)).toBe("A student has submitted a doubt with an attachment.");
    expect(doubtSummary("", false)).toBe("A student has submitted a doubt.");
  });
});

describe("new-doubt email notification", () => {
  beforeEach(async () => {
    await resetDb();
    invalidateSettingsCache();
  });

  it("emails the student name + the question summary on a new doubt", async () => {
    const sent = mockEmail();
    await enableNotify();
    const { a, csrf } = await studentAgent("n1@test.local");
    const res = await a.post("/api/doubts").set("X-CSRF-Token", csrf).field("body", "What is CPM in advertising?");
    expect(res.status).toBe(201);

    const notifyJobs = (await prisma.job.findMany({ where: { type: "sendEmail" } }))
      .filter((j) => (j.payload as { type?: string }).type === "newMessageNotify");
    expect(notifyJobs).toHaveLength(1);
    expect(notifyJobs[0]!.dedupeKey).toMatch(/^notify:/);

    await runDueJobs();
    const notes = sent.filter(isNotify);
    expect(notes).toHaveLength(1);
    expect(notes[0]!.to).toBe("notify@test.local");
    expect(notes[0]!.subject).toBe("You have received a new doubt from Student");
    expect(notes[0]!.text).toContain("What is CPM in advertising?");
    expect(notes[0]!.text).not.toContain("StudentPass1"); // no credentials
  });

  it('falls back to "A student" when the name is missing', async () => {
    const sent = mockEmail();
    await enableNotify();
    await makeStudent("noname@test.local", true);
    await prisma.user.update({ where: { email: "noname@test.local" }, data: { name: "" } });
    const a = agent();
    const { csrf } = await login(a, "noname@test.local", "StudentPass1");
    await a.post("/api/doubts").set("X-CSRF-Token", csrf).field("body", "hi");
    await runDueJobs();
    expect(sent.find(isNotify)?.subject).toBe("You have received a new doubt from A student");
  });

  it("notifies every address when multiple recipients are configured", async () => {
    const sent = mockEmail();
    await enableNotify("one@test.local, two@test.local");
    const { a, csrf } = await studentAgent("nm@test.local");
    await a.post("/api/doubts").set("X-CSRF-Token", csrf).field("body", "multi");
    await runDueJobs();
    expect(sent.filter(isNotify).map((m) => m.to).sort()).toEqual(["one@test.local", "two@test.local"]);
  });

  it("sends nothing when notifications are disabled", async () => {
    const sent = mockEmail();
    const { a, csrf } = await studentAgent("n2@test.local");
    await a.post("/api/doubts").set("X-CSRF-Token", csrf).field("body", "disabled test");
    await runDueJobs();
    expect(sent.filter(isNotify)).toHaveLength(0);
  });

  it("notifies on a student follow-up message too", async () => {
    const sent = mockEmail();
    await enableNotify();
    const { a, csrf } = await studentAgent("n3@test.local");
    const created = await a.post("/api/doubts").set("X-CSRF-Token", csrf).field("body", "first");
    const doubtId = created.body.doubt.id;
    await a.post(`/api/doubts/${doubtId}/messages`).set("X-CSRF-Token", csrf).field("body", "a follow-up");
    await runDueJobs();
    expect(sent.filter(isNotify)).toHaveLength(2);
  });

  it("is idempotent — running jobs twice sends one notification per message", async () => {
    const sent = mockEmail();
    await enableNotify();
    const { a, csrf } = await studentAgent("n4@test.local");
    await a.post("/api/doubts").set("X-CSRF-Token", csrf).field("body", "idempotent");
    await runDueJobs();
    await runDueJobs();
    expect(sent.filter(isNotify)).toHaveLength(1);
  });

  it("the test-email endpoint sends the notification and creates no doubt/draft", async () => {
    const sent = mockEmail();
    await enableNotify("test-addr@test.local");
    const { a, csrf } = await loginAsAdmin();
    const res = await a.post("/api/admin/settings/test-notify").set("X-CSRF-Token", csrf).send({});
    expect(res.status).toBe(200);
    expect(sent.find(isNotify)?.to).toBe("test-addr@test.local");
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
    expect(sent.filter(isNotify).map((m) => m.to)).toEqual(["first@test.local", "second@test.local"]);
  });
});
