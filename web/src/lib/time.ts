// Student doubt submission time in IST (Asia/Kolkata), e.g.
// "22 December 2026 · 02:30 PM IST".
export function fmtSubmittedIST(iso: string | undefined | null): string {
  if (!iso) return "date unavailable";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "date unavailable";
  const date = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "Asia/Kolkata" }).format(d);
  const time = new Intl.DateTimeFormat("en-US", { hour: "2-digit", minute: "2-digit", hour12: true, timeZone: "Asia/Kolkata" }).format(d);
  return `${date} · ${time} IST`;
}

// Deadline in IST — same format as submission time.
export const fmtDeadlineIST = fmtSubmittedIST;

// Human countdown, e.g. "1 day 3 hours 12 minutes 5 seconds". Days/hours shown only
// when relevant; minutes and seconds always shown so the timer visibly ticks.
export function fmtRemaining(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const days = Math.floor(total / 86400);
  const hours = Math.floor((total % 86400) / 3600);
  const mins = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  const parts: string[] = [];
  if (days) parts.push(`${days} day${days === 1 ? "" : "s"}`);
  if (days || hours) parts.push(`${hours} hour${hours === 1 ? "" : "s"}`);
  parts.push(`${mins} minute${mins === 1 ? "" : "s"}`);
  parts.push(`${secs} second${secs === 1 ? "" : "s"}`);
  return parts.join(" ");
}
