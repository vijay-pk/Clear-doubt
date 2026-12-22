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
