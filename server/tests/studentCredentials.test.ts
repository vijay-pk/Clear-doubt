import { describe, it, expect, beforeEach } from "vitest";
import { agent, login, resetDb, loginAsAdmin, prisma, runDueJobs } from "./helpers.js";
import { setEmailProvider, type EmailMessage } from "../src/email/emailService.js";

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

describe("student credentials + mandatory password change", () => {
  beforeEach(resetDb);

  it("creating a student assigns the temp password, flags change, and queues a credential email", async () => {
    const sent = mockEmail();
    const { a, csrf } = await loginAsAdmin();
    const res = await a.post("/api/admin/students").set("X-CSRF-Token", csrf).send({ name: "Rahul", email: "rahul@test.local", durationDays: 45 });
    expect(res.status).toBe(201);

    const user = await prisma.user.findUnique({ where: { email: "rahul@test.local" } });
    expect(user?.mustChangePassword).toBe(true);
    expect(user?.credentialEmailStatus).toBe("PENDING");
    expect(user?.passwordHash).toBeTruthy();
    expect(user?.passwordHash).not.toContain("MPBA"); // stored hashed, not plaintext

    await runDueJobs();
    expect(sent.some((m) => m.to === "rahul@test.local" && /MPBA@123/.test(m.text))).toBe(true);
    const after = await prisma.user.findUnique({ where: { email: "rahul@test.local" } });
    expect(after?.credentialEmailStatus).toBe("SENT");
  });

  it("a student on the temp password is blocked until they change it", async () => {
    mockEmail();
    const { a: admin, csrf } = await loginAsAdmin();
    await admin.post("/api/admin/students").set("X-CSRF-Token", csrf).send({ name: "Stu", email: "stu2@test.local", durationDays: 45 });

    const a = agent();
    const { res } = await login(a, "stu2@test.local", "MPBA@123");
    expect(res.status).toBe(200);
    expect(res.body.redirect).toBe("/change-password");
    expect(res.body.user.mustChangePassword).toBe(true);

    const blocked = await a.get("/api/doubts");
    expect(blocked.status).toBe(403);
    expect(blocked.body.error.code).toBe("password_change_required");
  });

  it("changing the password clears the flag and grants access", async () => {
    mockEmail();
    const { a: admin, csrf } = await loginAsAdmin();
    await admin.post("/api/admin/students").set("X-CSRF-Token", csrf).send({ name: "Stu", email: "stu3@test.local", durationDays: 90 });

    const a = agent();
    const { csrf: scsrf } = await login(a, "stu3@test.local", "MPBA@123");
    const changed = await a.post("/api/auth/change-password").set("X-CSRF-Token", scsrf).send({ currentPassword: "MPBA@123", newPassword: "BrandNew123" });
    expect(changed.status).toBe(200);
    const user = await prisma.user.findUnique({ where: { email: "stu3@test.local" } });
    expect(user?.mustChangePassword).toBe(false);

    const ok = await a.get("/api/doubts");
    expect(ok.status).toBe(200);
  });

  it("bulk CSV import normalizes international phones, skips duplicates, and is idempotent", async () => {
    mockEmail();
    const { a, csrf } = await loginAsAdmin();
    // Arun has no duration -> needs the admin default at commit.
    const csv = [
      "name,email,country_code,phone,student_id,duration_days,expiry_date",
      "Rahul,rahul@test.local,+91,9876543210,STU001,45,",
      "John,john@test.local,+1,4155552671,STU002,90,",
      "Arun,arun@test.local,,,STU003,,",
    ].join("\n");

    const parsed = await a.post("/api/admin/students/import/parse").set("X-CSRF-Token", csrf).attach("file", Buffer.from(csv), "students.csv");
    expect(parsed.status).toBe(200);
    expect(parsed.body.rows).toHaveLength(3);
    const john = parsed.body.rows.find((r: { email: string }) => r.email === "john@test.local");
    expect(john.phone).toBe("+14155552671");
    const arun = parsed.body.rows.find((r: { email: string }) => r.email === "arun@test.local");
    expect(arun.status).toBe("needs_duration");

    const commit = await a.post("/api/admin/students/import/commit").set("X-CSRF-Token", csrf).send({
      fileName: "students.csv",
      defaultDurationDays: 45,
      rows: [
        { name: "Rahul", email: "rahul@test.local", phone: "+919876543210", studentIdNo: "STU001", durationDays: 45 },
        { name: "John", email: "john@test.local", phone: "+14155552671", studentIdNo: "STU002", durationDays: 90 },
        { name: "Arun", email: "arun@test.local", studentIdNo: "STU003" }, // uses default 45
      ],
    });
    expect(commit.status).toBe(200);
    expect(commit.body.result.created).toBe(3);

    const rahul = await prisma.user.findUnique({ where: { email: "rahul@test.local" } });
    expect(rahul?.phone).toBe("+919876543210");
    expect(rahul?.mustChangePassword).toBe(true);
    const arunU = await prisma.user.findUnique({ where: { email: "arun@test.local" } });
    expect(arunU?.accessExpiresAt).toBeTruthy(); // got the default duration

    // Credential emails queued for each.
    await runDueJobs();

    // Re-commit the same rows: all duplicates, no new accounts.
    const again = await a.post("/api/admin/students/import/commit").set("X-CSRF-Token", csrf).send({
      fileName: "students.csv",
      defaultDurationDays: 45,
      rows: [{ name: "Rahul", email: "rahul@test.local", durationDays: 45 }],
    });
    expect(again.body.result.duplicates).toBe(1);
    expect(again.body.result.created).toBe(0);
    expect(await prisma.user.count({ where: { role: "STUDENT" } })).toBe(3);
  });
});
