import { prisma } from "../db/prisma.js";

const WINDOW_MS = 24 * 60 * 60 * 1000;

// The WhatsApp 24h customer-service window is open only if the student messaged
// the business number within the last 24h (recorded by the Cloud webhook).
// Unknown/never → closed, so delivery falls back to the approved template.
export async function isWindowOpen(studentId: string): Promise<boolean> {
  const u = await prisma.user.findUnique({ where: { id: studentId }, select: { whatsappLastInboundAt: true } });
  const t = u?.whatsappLastInboundAt;
  return Boolean(t && Date.now() - t.getTime() < WINDOW_MS);
}
