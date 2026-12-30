import { describe, it, expect } from "vitest";
import { businessDeadline, slaStatus } from "../src/sla/deadline.js";

// IST helpers for assertions (independent of the implementation's internals).
const istWeekday = (d: Date) =>
  new Intl.DateTimeFormat("en-US", { weekday: "long", timeZone: "Asia/Kolkata" }).format(d);
const istHm = (d: Date) =>
  new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "Asia/Kolkata" }).format(d);

// Rule B: 2 business days, skipping Sat/Sun, preserving IST time-of-day.
const NEXT: Record<string, string> = {
  Monday: "Wednesday",
  Tuesday: "Thursday",
  Wednesday: "Friday",
  Thursday: "Monday",
  Friday: "Tuesday",
  Saturday: "Tuesday",
  Sunday: "Tuesday",
};

describe("businessDeadline (Rule B, IST)", () => {
  // A full week of consecutive calendar dates at 15:00 IST — covers every weekday.
  const week = [
    "2026-12-20", "2026-12-21", "2026-12-22", "2026-12-23",
    "2026-12-24", "2026-12-25", "2026-12-26",
  ];

  for (const date of week) {
    it(`maps ${date} 15:00 IST to the correct business-day deadline`, () => {
      const sub = new Date(`${date}T15:00:00+05:30`);
      const dl = businessDeadline(sub);
      expect(istWeekday(dl)).toBe(NEXT[istWeekday(sub)]);
      expect(istHm(dl)).toBe("15:00"); // time-of-day preserved
    });
  }

  it("preserves a near-midnight IST time", () => {
    const sub = new Date("2026-12-21T00:30:00+05:30"); // Monday 00:30 IST
    const dl = businessDeadline(sub);
    expect(istWeekday(dl)).toBe("Wednesday");
    expect(istHm(dl)).toBe("00:30");
  });

  it("handles a month/year-end transition", () => {
    const sub = new Date("2026-12-31T15:00:00+05:30"); // Thursday 31 Dec 2026 IST
    const dl = businessDeadline(sub);
    // Thursday -> Monday (next week, next month/year).
    expect(istWeekday(dl)).toBe("Monday");
    expect(istHm(dl)).toBe("15:00");
    const istDate = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" }).format(dl);
    expect(istDate).toBe("2027-01-04");
  });

  it("matches the specified Friday/Saturday/Sunday deadline weekdays", () => {
    const fri = businessDeadline(new Date("2026-12-25T10:00:00+05:30")); // Friday
    const sat = businessDeadline(new Date("2026-12-26T10:00:00+05:30")); // Saturday
    const sun = businessDeadline(new Date("2026-12-27T10:00:00+05:30")); // Sunday
    expect(istWeekday(fri)).toBe("Tuesday");
    expect(istWeekday(sat)).toBe("Tuesday");
    expect(istWeekday(sun)).toBe("Tuesday");
  });
});

describe("slaStatus", () => {
  const deadline = new Date("2026-12-23T12:00:00Z");

  it("is ANSWERED once delivered, regardless of deadline", () => {
    expect(slaStatus({ deliveredAt: new Date(), responseDeadlineAt: deadline }, new Date("2027-01-01T00:00:00Z"))).toBe("ANSWERED");
  });
  it("is ON_TIME when more than 24h remain", () => {
    const now = new Date(deadline.getTime() - 48 * 3600 * 1000);
    expect(slaStatus({ deliveredAt: null, responseDeadlineAt: deadline }, now)).toBe("ON_TIME");
  });
  it("is DUE_SOON within 24h", () => {
    const now = new Date(deadline.getTime() - 6 * 3600 * 1000);
    expect(slaStatus({ deliveredAt: null, responseDeadlineAt: deadline }, now)).toBe("DUE_SOON");
  });
  it("is OVERDUE past the deadline", () => {
    const now = new Date(deadline.getTime() + 60 * 1000);
    expect(slaStatus({ deliveredAt: null, responseDeadlineAt: deadline }, now)).toBe("OVERDUE");
  });
  it("is DELIVERY_FAILED when website delivery failed and nothing delivered", () => {
    expect(slaStatus({ deliveredAt: null, responseDeadlineAt: deadline, websiteDeliveryFailed: true }, new Date())).toBe("DELIVERY_FAILED");
  });
});
