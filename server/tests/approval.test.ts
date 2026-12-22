import { describe, it, expect, beforeEach } from "vitest";
import { agent, resetDb, makeStudent, login, loginAsAdmin, runDueJobs, prisma } from "./helpers.js";

async function studentDoubt(email: string, body: string) {
  await makeStudent(email, true);
  const a = agent();
  const { csrf } = await login(a, email, "StudentPass1");
  const r = await a.post("/api/doubts").set("X-CSRF-Token", csrf).field("body", body);
  await runDueJobs();
  const draft = await prisma.responseDraft.findFirstOrThrow();
  return { a, csrf, doubtId: r.body.doubt.id, draftId: draft.id };
}

describe("mandatory approval workflow", () => {
  beforeEach(resetDb);

  it("9. approving a draft delivers it (website message + ANSWERED + email log)", async () => {
    const { doubtId, draftId } = await studentDoubt("a9@test.local", "Explain supply and demand");
    const { a: admin, csrf } = await loginAsAdmin();
    const res = await admin.post(`/api/admin/drafts/${draftId}/approve`).set("X-CSRF-Token", csrf).send({});
    expect(res.status).toBe(200);
    await runDueJobs();

    const doubt = await prisma.doubt.findUniqueOrThrow({ where: { id: doubtId }, include: { messages: true } });
    expect(doubt.status).toBe("ANSWERED");
    expect(doubt.messages.some((m) => m.sender === "TUTOR")).toBe(true);
    const website = await prisma.deliveryLog.findFirst({ where: { channel: "WEBSITE", status: "SENT" } });
    expect(website).toBeTruthy();
    const email = await prisma.deliveryLog.findFirst({ where: { channel: "EMAIL" } });
    expect(email).toBeTruthy();
    const draft = await prisma.responseDraft.findUniqueOrThrow({ where: { id: draftId } });
    expect(draft.status).toBe("SENT");
  });

  it("10. editing before approve sends the edited text", async () => {
    const { doubtId, draftId } = await studentDoubt("a10@test.local", "What is inflation?");
    const { a: admin, csrf } = await loginAsAdmin();
    await admin.post(`/api/admin/drafts/${draftId}/approve`).set("X-CSRF-Token", csrf).send({ editedText: "Edited tutor answer." });
    await runDueJobs();
    const doubt = await prisma.doubt.findUniqueOrThrow({ where: { id: doubtId }, include: { messages: true } });
    const tutor = doubt.messages.find((m) => m.sender === "TUTOR");
    expect(tutor?.body).toBe("Edited tutor answer.");
  });

  it("11. rejecting sends nothing", async () => {
    const { doubtId, draftId } = await studentDoubt("a11@test.local", "Reject me");
    const { a: admin, csrf } = await loginAsAdmin();
    await admin.post(`/api/admin/drafts/${draftId}/reject`).set("X-CSRF-Token", csrf).send({ reason: "off-topic" });
    await runDueJobs();
    const tutor = await prisma.doubtMessage.count({ where: { sender: "TUTOR", doubtId } });
    expect(tutor).toBe(0);
    const draft = await prisma.responseDraft.findUniqueOrThrow({ where: { id: draftId } });
    expect(draft.status).toBe("REJECTED");
  });

  it("12. the removed regenerate route no longer exists", async () => {
    const { draftId } = await studentDoubt("a12@test.local", "No regenerate");
    const { a: admin, csrf } = await loginAsAdmin();
    const res = await admin.post(`/api/admin/drafts/${draftId}/regenerate`).set("X-CSRF-Token", csrf).send({});
    expect(res.status).toBe(404);
  });

  it("save draft persists the admin answer without sending, keeping the question", async () => {
    const { doubtId, draftId } = await studentDoubt("sv@test.local", "Save my draft");
    const { a: admin, csrf } = await loginAsAdmin();
    const res = await admin.post(`/api/admin/drafts/${draftId}/save`).set("X-CSRF-Token", csrf).send({ editedText: "My own answer in progress." });
    expect(res.status).toBe(200);
    await runDueJobs();

    const draft = await prisma.responseDraft.findUniqueOrThrow({ where: { id: draftId } });
    expect(draft.editedText).toBe("My own answer in progress.");
    expect(draft.status).toBe("PENDING_APPROVAL"); // not sent
    expect(draft.answerText).toBeTruthy(); // original AI draft untouched
    expect(await prisma.doubtMessage.count({ where: { sender: "TUTOR", doubtId } })).toBe(0);
    // original student question still present
    expect(await prisma.doubtMessage.findUnique({ where: { id: draft.questionMessageId } })).toBeTruthy();
  });

  it("enhance improves the admin text (preserves it) and never changes the question", async () => {
    const { draftId } = await studentDoubt("en@test.local", "Enhance me");
    const { a: admin, csrf } = await loginAsAdmin();
    const before = await prisma.responseDraft.findUniqueOrThrow({ where: { id: draftId } });
    const res = await admin.post(`/api/admin/drafts/${draftId}/enhance`).set("X-CSRF-Token", csrf).send({ text: "supply  goes   up price down" });
    expect(res.status).toBe(200);
    // mock enhancer keeps the original words
    expect(res.body.enhanced).toContain("supply");
    expect(res.body.enhanced).toContain("price down");
    // enhance does not persist or change the question/draft
    const after = await prisma.responseDraft.findUniqueOrThrow({ where: { id: draftId } });
    expect(after.editedText).toBe(before.editedText);
    expect(after.questionMessageId).toBe(before.questionMessageId);
  });

  it("enhance with empty text is rejected (never calls the model empty)", async () => {
    const { draftId } = await studentDoubt("en2@test.local", "Empty enhance");
    const { a: admin, csrf } = await loginAsAdmin();
    const res = await admin.post(`/api/admin/drafts/${draftId}/enhance`).set("X-CSRF-Token", csrf).send({ text: "   " });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe("empty_answer");
  });

  it("approve sends the exact saved/edited text and keeps the question in history", async () => {
    const { doubtId, draftId } = await studentDoubt("ex@test.local", "Exact send");
    const { a: admin, csrf } = await loginAsAdmin();
    await admin.post(`/api/admin/drafts/${draftId}/save`).set("X-CSRF-Token", csrf).send({ editedText: "Final tutored answer." });
    await admin.post(`/api/admin/drafts/${draftId}/approve`).set("X-CSRF-Token", csrf).send({ editedText: "Final tutored answer." });
    await runDueJobs();
    const doubt = await prisma.doubt.findUniqueOrThrow({ where: { id: doubtId }, include: { messages: true } });
    expect(doubt.messages.find((m) => m.sender === "TUTOR")?.body).toBe("Final tutored answer.");
    const draft = await prisma.responseDraft.findUniqueOrThrow({ where: { id: draftId } });
    expect(await prisma.doubtMessage.findUnique({ where: { id: draft.questionMessageId } })).toBeTruthy();
  });

  it("a student cannot save, enhance or approve a draft", async () => {
    const { draftId } = await studentDoubt("secu@test.local", "No access");
    const { a, csrf } = await (await import("./helpers.js")).loginAsStudent("secu2@test.local");
    for (const path of ["save", "enhance", "approve"]) {
      const res = await a.post(`/api/admin/drafts/${draftId}/${path}`).set("X-CSRF-Token", csrf).send({ editedText: "x", text: "x" });
      expect(res.status).toBe(403);
    }
  });

  it("request more details sends a clarification and leaves the doubt awaiting the student", async () => {
    const { doubtId, draftId } = await studentDoubt("rd@test.local", "vague question");
    const { a: admin, csrf } = await loginAsAdmin();
    const r = await admin.post(`/api/admin/drafts/${draftId}/request-details`).set("X-CSRF-Token", csrf).send({ message: "Please share more context." });
    expect(r.status).toBe(200);
    await runDueJobs();
    const doubt = await prisma.doubt.findUniqueOrThrow({ where: { id: doubtId }, include: { messages: true } });
    expect(doubt.status).toBe("AWAITING_STUDENT");
    expect(doubt.messages.find((m) => m.sender === "TUTOR")?.body).toBe("Please share more context.");
  });

  it("recent-doubts returns the latest student questions with status (empty when none)", async () => {
    const { a: admin } = await loginAsAdmin();
    const empty = await admin.get("/api/admin/recent-doubts");
    expect(empty.status).toBe(200);
    expect(empty.body.doubts).toEqual([]);

    await studentDoubt("rd1@test.local", "How does audience targeting work in Meta Ads?");
    const res = await admin.get("/api/admin/recent-doubts");
    expect(res.body.doubts.length).toBeGreaterThanOrEqual(1);
    expect(res.body.doubts.length).toBeLessThanOrEqual(5);
    const d = res.body.doubts[0];
    expect(d.studentName).toBeTruthy();
    expect(d.preview).toContain("targeting");
    expect(["OPEN", "AWAITING_STUDENT", "ANSWERED", "CLOSED"]).toContain(d.status);
  });

  it("13. delivery is idempotent — running jobs twice sends once", async () => {
    const { doubtId, draftId } = await studentDoubt("a13@test.local", "Idempotency check");
    const { a: admin, csrf } = await loginAsAdmin();
    await admin.post(`/api/admin/drafts/${draftId}/approve`).set("X-CSRF-Token", csrf).send({});
    await runDueJobs();
    await runDueJobs(); // run again
    const tutor = await prisma.doubtMessage.count({ where: { sender: "TUTOR", doubtId } });
    expect(tutor).toBe(1);
    const emailLogs = await prisma.deliveryLog.count({ where: { channel: "EMAIL" } });
    expect(emailLogs).toBe(1);
  });
});
