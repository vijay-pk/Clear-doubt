// Formats a tutor answer for WhatsApp free-form (24h window open). Includes the
// student's name + original question (so a student with many doubts knows which
// one is answered) and converts Markdown to WhatsApp's own formatting
// (*bold*, _italic_, ~strike~). Unicode (Malayalam, etc.) passes through.

const QUESTION_MAX = 1200;
const MESSAGE_MAX = 4096;

export function markdownToWhatsApp(md: string): string {
  return md
    .replace(/\r\n/g, "\n")
    .replace(/```[a-zA-Z0-9]*\n?/g, "```") // keep code blocks, drop language tags
    .replace(/^#{1,6}\s+(.+)$/gm, "*$1*") // headings → bold line
    .replace(/\*\*(.+?)\*\*/g, "*$1*") // **bold** → *bold*
    .replace(/__(.+?)__/g, "*$1*") // __bold__ → *bold*
    .replace(/~~(.+?)~~/g, "~$1~") // ~~strike~~ → ~strike~
    .replace(/^(\s*)[-*]\s+/gm, "$1• ") // bullet lists
    .replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g, "$1 ($2)") // [text](url)
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

// Trim trailing whitespace and cap length, preserving internal line breaks.
function capped(text: string, max: number): { value: string; truncated: boolean } {
  const clean = (text ?? "").replace(/\r\n/g, "\n").trim();
  if (clean.length <= max) return { value: clean, truncated: false };
  return { value: `${clean.slice(0, max - 1).trimEnd()}…`, truncated: true };
}

// Build the free-form WhatsApp body. Returns `truncated` so the caller can flag
// the admin instead of silently cutting the approved answer.
export function formatWhatsAppAnswer(opts: {
  name: string;
  question: string;
  answer: string;
  isClarification?: boolean;
}): { text: string; truncated: boolean } {
  const q = capped(opts.question || "Your doubt", QUESTION_MAX);
  const hi = opts.name?.trim() ? `Hello ${opts.name.trim()},` : "Hello,";
  const heading = opts.isClarification ? "Your tutor needs a little more detail." : "Your doubt has been answered!";
  const label = opts.isClarification ? "Tutor's question:" : "Answer:";
  const head = `${hi}\n\n${heading}\n\nYour Question:\n${q.value}\n\n${label}\n`;
  const foot = `\n\nRegards,\nAdways Academy Team`;
  const room = MESSAGE_MAX - head.length - foot.length;
  const a = capped(markdownToWhatsApp(opts.answer), Math.max(0, room));
  return { text: head + a.value + foot, truncated: q.truncated || a.truncated };
}
