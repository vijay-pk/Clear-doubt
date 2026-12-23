import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { api, ApiError } from "../../lib/api";
import { useToast } from "../../lib/toast";
import { fmtSubmittedIST } from "../../lib/time";
import { Card, Badge, Button, Skeleton, EmptyState } from "../../components/ui";

interface Log {
  id: string;
  channel: string;
  status: string;
  providerMessageId?: string | null;
  error?: string | null;
  attempts: number;
  templateUsed: boolean;
  lastAttemptAt?: string | null;
  createdAt: string;
  sentAt?: string | null;
  draftId: string;
  doubtId: string;
  studentName: string;
  question: string;
  answer: string;
  approvedAt?: string | null;
}

const tone: Record<string, "green" | "amber" | "red" | "neutral" | "blue"> = {
  PENDING: "amber",
  QUEUED: "blue",
  SENDING: "blue",
  SENT: "green",
  DELIVERED: "green",
  READ: "green",
  FAILED: "red",
  BLOCKED: "red",
  SKIPPED: "neutral",
};
const DONE = new Set(["SENT", "DELIVERED", "READ"]);

export default function DeliveryLogs() {
  const qc = useQueryClient();
  const toast = useToast();
  const [busy, setBusy] = useState<string | null>(null);
  const { data, isLoading } = useQuery({
    queryKey: ["delivery"],
    queryFn: async () => (await api.get<{ logs: Log[] }>("/admin/delivery-logs")).logs,
    refetchInterval: 8000,
  });

  async function retry(id: string) {
    setBusy(id);
    try {
      await api.post(`/admin/delivery-logs/${id}/retry`, {});
      toast("Retrying delivery.", "success");
      qc.invalidateQueries({ queryKey: ["delivery"] });
    } catch (err) {
      toast(err instanceof ApiError ? err.message : "Retry failed", "error");
    } finally {
      setBusy(null);
    }
  }

  // Group per draft (newest first), keeping channel order WhatsApp, Email, Website.
  const groups: { draftId: string; head: Log; logs: Log[] }[] = [];
  const byDraft = new Map<string, Log[]>();
  for (const l of data ?? []) {
    if (!byDraft.has(l.draftId)) byDraft.set(l.draftId, []);
    byDraft.get(l.draftId)!.push(l);
  }
  const order: Record<string, number> = { WHATSAPP: 0, EMAIL: 1, WEBSITE: 2 };
  for (const [draftId, logs] of byDraft) {
    logs.sort((a, b) => (order[a.channel] ?? 9) - (order[b.channel] ?? 9));
    groups.push({ draftId, head: logs[0]!, logs });
  }

  return (
    <div className="max-w-3xl">
      <h1 className="mb-1 text-2xl font-semibold tracking-tight">Delivery</h1>
      <p className="mb-5 text-sm" style={{ color: "var(--text-soft)" }}>
        Per-channel delivery of approved answers. Each channel is independent, idempotent, and retryable.
      </p>
      {isLoading ? (
        <Skeleton className="h-24" />
      ) : !groups.length ? (
        <EmptyState icon="📤" title="No deliveries yet" />
      ) : (
        <div className="space-y-3">
          {groups.map((g) => (
            <Card key={g.draftId}>
              <div className="mb-2 flex items-center justify-between gap-3">
                <span className="text-sm font-medium">{g.head.studentName}</span>
                <span className="text-xs" style={{ color: "var(--text-soft)" }}>
                  {g.head.approvedAt ? `Approved ${fmtSubmittedIST(g.head.approvedAt)}` : ""}
                </span>
              </div>
              <div className="mb-1 line-clamp-2 text-sm" style={{ color: "var(--text-soft)" }}>
                <span className="font-medium" style={{ color: "var(--text)" }}>Q: </span>{g.head.question}
              </div>
              <div className="mb-3 line-clamp-2 text-sm" style={{ color: "var(--text-soft)" }}>
                <span className="font-medium" style={{ color: "var(--text)" }}>A: </span>{g.head.answer}
              </div>
              <div className="space-y-2 border-t pt-2" style={{ borderColor: "var(--border)" }}>
                {g.logs.map((l) => (
                  <div key={l.id} className="flex items-center justify-between gap-3 text-sm">
                    <div className="flex min-w-0 flex-wrap items-center gap-2">
                      <Badge tone="blue">{l.channel}</Badge>
                      <Badge tone={tone[l.status] ?? "neutral"}>{l.status.toLowerCase()}</Badge>
                      {l.templateUsed && <span className="text-xs" style={{ color: "var(--text-soft)" }}>template</span>}
                      {l.attempts > 1 && <span className="text-xs" style={{ color: "var(--text-soft)" }}>×{l.attempts}</span>}
                      {l.error && <span className="text-xs text-red-500">{l.error}</span>}
                    </div>
                    {l.channel !== "WEBSITE" && !DONE.has(l.status) && (
                      <Button variant="secondary" loading={busy === l.id} onClick={() => retry(l.id)}>
                        Retry {l.channel === "WHATSAPP" ? "WhatsApp" : "Email"}
                      </Button>
                    )}
                  </div>
                ))}
              </div>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}
