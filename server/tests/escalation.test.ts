import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { agent, resetDb, makeStudent, login, runDueJobs, prisma } from "./helpers.js";
import { setEmailProvider, type EmailMessage } from "../src/email/emailService.js";
import { slaSweep } from "../src/jobs/handlers/slaSweep.js";

const RECIPIENT = "ameen.m@adways.in"; // escalation recipient default

function mockEmail() {
  const sent: EmailMessage[] = [];
  setEmailProvider({ async send(msg) { sent.push(msg); return { id: `mock-${sent.length}` }; } });
  return sent;
}

// Create a doubt via the student API, then force its deadline into a chosen window.
async function doubtDueIn(email: string, body: string, msFromNow: number) {
  const { user } = await makeStudent(email, true);
  const a = agent();
  const { csrf } = await login(a, email, "StudentPass1");
  const r = await a.post("/api/doubts").set("X-CSRF-Token", csrf).field("body", body);
  const doubtId = r.body.doubt.id as string;
  await prisma.doubt.update({
    where: { id: doubtId },
    data: { responseDeadlineAt: new Date(Date.now() + msFromNow), deliveredAt: null, escalationTriggeredAt: null, escalationEmailStatus: null },
  });
  return { doubtId, user };
}

const HOUR = 60 * 60 * 1000;

describe("SLA escalation", () => {
  beforeEach(resetDb);
  afterEach(() => setEmailProvider({ async send() { return {}; } }));

  it("sends one escalation email with the student's name, question and deadline", async () => {
    const sent = mockEmail();
    await doubtDueIn("esc1@test.local", "How do I run a lookalike campaign?", 6 * HOUR);
    await slaSweep();
    await runDueJobs();

    expect(sent).toHaveLength(1);
    const msg = sent[0]!;
    expect(msg.to).toBe(RECIPIENT);
    expect(msg.subject).toContain("URGENT");
    expect(msg.subject).toContain("Student"); // makeStudent names the user "Student"
    expect(msg.text).toContain("lookalike campaign");
    expect(msg.text).toMatch(/Expected Response Deadline/i);
  });

  it("does not escalate a doubt outside the 12h window", async () => {
    const sent = mockEmail();
    await doubtDueIn("esc-far@test.local", "Not urgent yet", 48 * HOUR);
    await slaSweep();
    await runDueJobs();
    expect(sent).toHaveLength(0);
  });

  it("escalates overdue doubts too", async () => {
    const sent = mockEmail();
    await doubtDueIn("esc-over@test.local", "Overdue question", -2 * HOUR);
    await slaSweep();
    await runDueJobs();
    expect(sent).toHaveLength(1);
  });

  it("is idempotent — repeated sweeps send exactly one email", async () => {
    const sent = mockEmail();
    const { doubtId } = await doubtDueIn("esc-idem@test.local", "Only once", 3 * HOUR);
    await slaSweep();
    await slaSweep();
    await runDueJobs();
    await slaSweep();
    await runDueJobs();
    expect(sent).toHaveLength(1);
    const d = await prisma.doubt.findUniqueOrThrow({ where: { id: doubtId } });
    expect(d.escalationEmailStatus).toBe("SENT");
    expect(d.escalationTriggeredAt).not.toBeNull();
  });

  it("does not escalate a doubt already delivered", async () => {
    const sent = mockEmail();
    const { doubtId } = await doubtDueIn("esc-done@test.local", "Already answered", 3 * HOUR);
    await prisma.doubt.update({ where: { id: doubtId }, data: { deliveredAt: new Date() } });
    await slaSweep();
    await runDueJobs();
    expect(sent).toHaveLength(0);
  });

  it("cancels the email if the doubt is delivered between claim and send", async () => {
    const sent = mockEmail();
    const { doubtId } = await doubtDueIn("esc-race@test.local", "Answered mid-flight", 3 * HOUR);
    await slaSweep(); // claims + enqueues the email job
    await prisma.doubt.update({ where: { id: doubtId }, data: { deliveredAt: new Date() } });
    await runDueJobs(); // sendEmail re-checks deliveredAt and skips
    expect(sent).toHaveLength(0);
    const d = await prisma.doubt.findUniqueOrThrow({ where: { id: doubtId } });
    expect(d.escalationEmailStatus).toBeNull();
  });

  it("sends no further reminder after a doubt is answered post-escalation", async () => {
    const sent = mockEmail();
    const { doubtId } = await doubtDueIn("esc-after@test.local", "Answered after escalation", 3 * HOUR);
    await slaSweep();
    await runDueJobs();
    expect(sent).toHaveLength(1);
    // Admin answers later.
    await prisma.doubt.update({ where: { id: doubtId }, data: { deliveredAt: new Date() } });
    await slaSweep();
    await runDueJobs();
    expect(sent).toHaveLength(1); // still just the one
  });

  it("retries safely when the email provider fails, then succeeds", async () => {
    // First attempt throws, recording FAILED; the job queue will retry.
    let fail = true;
    const sent: EmailMessage[] = [];
    setEmailProvider({
      async send(msg) {
        if (fail) throw new Error("resend down");
        sent.push(msg);
        return { id: "ok" };
      },
    });
    const { doubtId } = await doubtDueIn("esc-retry@test.local", "Retry me", 3 * HOUR);
    await slaSweep();
    await runDueJobs(); // fails
    let d = await prisma.doubt.findUniqueOrThrow({ where: { id: doubtId } });
    expect(d.escalationEmailStatus).toBe("FAILED");
    expect(sent).toHaveLength(0);

    // Provider recovers; make the retry due now and run it.
    fail = false;
    await prisma.job.updateMany({ where: { type: "sendEmail", status: { in: ["PENDING", "FAILED"] } }, data: { runAt: new Date(Date.now() - 1000), status: "PENDING" } });
    await runDueJobs();
    d = await prisma.doubt.findUniqueOrThrow({ where: { id: doubtId } });
    expect(d.escalationEmailStatus).toBe("SENT");
    expect(sent).toHaveLength(1);
  });
});
