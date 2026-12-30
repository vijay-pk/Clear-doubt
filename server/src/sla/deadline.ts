// Response SLA: business-day deadline + status derivation.
//
// Deadline rule (confirmed): 2 business days from submission, skipping Saturday and
// Sunday, preserving the IST time-of-day. India observes no DST, so adding whole
// calendar days to the UTC instant preserves the IST wall-clock time exactly.
//
// Submission weekday -> deadline weekday:
//   Mon->Wed, Tue->Thu, Wed->Fri, Thu->Mon, Fri->Tue, Sat->Tue, Sun->Tue
//
// Implemented as "calendar days to add", keyed by the IST day-of-week of submission
// (0=Sun .. 6=Sat). This is the single source of truth; the SQL backfill in
// migration 7_doubt_sla mirrors it.

const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

// IST day-of-week (0=Sun..6=Sat) for a UTC instant.
function istDayOfWeek(d: Date): number {
  return new Date(d.getTime() + IST_OFFSET_MS).getUTCDay();
}

// Calendar days to add for a 2-business-day deadline, by IST submission weekday.
// Thu(4)/Fri(5) cross the weekend => +4; Sat(6) => +3; everything else => +2.
const DAYS_TO_ADD: Record<number, number> = { 0: 2, 1: 2, 2: 2, 3: 2, 4: 4, 5: 4, 6: 3 };

export function businessDeadline(submittedAt: Date): Date {
  const add = DAYS_TO_ADD[istDayOfWeek(submittedAt)] ?? 2;
  return new Date(submittedAt.getTime() + add * DAY_MS);
}

export type SlaStatus = "ANSWERED" | "DELIVERY_FAILED" | "OVERDUE" | "DUE_SOON" | "ON_TIME";

export const DUE_SOON_MS = 24 * 60 * 60 * 1000; // admin "urgent" warning threshold
export const ESCALATION_MS = 12 * 60 * 60 * 1000; // escalation email threshold

export interface SlaInput {
  deliveredAt: Date | null;
  responseDeadlineAt: Date | null;
  websiteDeliveryFailed?: boolean;
}

// Derive the SLA status. deliveredAt (website delivery) is the completion signal —
// admin approval alone never counts.
export function slaStatus(input: SlaInput, now: Date = new Date()): SlaStatus {
  if (input.deliveredAt) return "ANSWERED";
  if (input.websiteDeliveryFailed) return "DELIVERY_FAILED";
  if (!input.responseDeadlineAt) return "ON_TIME";
  const remaining = input.responseDeadlineAt.getTime() - now.getTime();
  if (remaining <= 0) return "OVERDUE";
  if (remaining <= DUE_SOON_MS) return "DUE_SOON";
  return "ON_TIME";
}
