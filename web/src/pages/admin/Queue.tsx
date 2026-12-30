import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api, ApiError } from "../../lib/api";
import { useToast } from "../../lib/toast";
import { fmtSubmittedIST, fmtRemaining } from "../../lib/time";
import { Card, Button, Textarea, Badge, Skeleton, EmptyState } from "../../components/ui";

type SlaStatus = "ON_TIME" | "DUE_SOON" | "OVERDUE" | "ANSWERED" | "DELIVERY_FAILED";
interface Sla {
  submittedAt: string; responseDeadlineAt: string | null; deliveredAt: string | null;
  remainingMs: number | null; status: SlaStatus;
}
interface QueueDraft {
  id: string; confidence: number; evidenceSufficient: boolean; isClarification: boolean; answerText: string | null; createdAt: string;
  doubt: { student: { name: string; email: string } };
  questionMessage: { body: string; createdAt: string; attachments: { id: string; mimeType: string; status: string }[] };
  _count: { citations: number };
  sla?: Sla;
}
interface Citation { id: string; snippet: string; score: number; }
interface ThreadMsg { id: string; sender: "STUDENT" | "TUTOR" | "SYSTEM"; body: string; createdAt: string; attachments?: { id: string; originalName: string }[]; }
interface DraftDetail extends QueueDraft {
  editedText: string | null;
  preEnhanceText: string | null;
  citations: Citation[];
  questionMessage: QueueDraft["questionMessage"] & { attachments: { id: string; mimeType: string; status: string; ocrText?: string | null }[] };
  doubt: QueueDraft["doubt"] & { messages: ThreadMsg[] };
}

const submittedOn = (iso: string | undefined) => `Submitted on: ${fmtSubmittedIST(iso)}`;

const SLA_TONE: Record<SlaStatus, "green" | "amber" | "red"> = {
  ON_TIME: "green", DUE_SOON: "amber", OVERDUE: "red", ANSWERED: "green", DELIVERY_FAILED: "red",
};
const SLA_LABEL: Record<SlaStatus, string> = {
  ON_TIME: "On time", DUE_SOON: "Due soon", OVERDUE: "Overdue", ANSWERED: "Answered", DELIVERY_FAILED: "Delivery failed",
};

function SlaInfo({ sla }: { sla?: Sla }) {
  if (!sla) return null;
  const pending = sla.status !== "ANSWERED";
  const remaining = sla.remainingMs ?? 0;
  return (
    <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs" style={{ color: "var(--text-soft)" }}>
      {sla.responseDeadlineAt && <span>Deadline: {fmtSubmittedIST(sla.responseDeadlineAt)}</span>}
      {pending && sla.responseDeadlineAt && (
        <span style={remaining <= 0 ? { color: "#ef4444", fontWeight: 600 } : undefined}>
          {remaining > 0 ? `Remaining: ${fmtRemaining(remaining)}` : "Overdue"}
        </span>
      )}
      <Badge tone={SLA_TONE[sla.status]}>{SLA_LABEL[sla.status]}</Badge>
    </div>
  );
}

export default function Queue() {
  const qc = useQueryClient();
  const [selected, setSelected] = useState<string | null>(null);
  const { data, isLoading } = useQuery({
    queryKey: ["queue"],
    queryFn: async () => (await api.get<{ drafts: QueueDraft[] }>("/admin/queue")).drafts,
    refetchInterval: 10000,
  });

  return (
    <div>
      <h1 className="mb-1 text-2xl font-semibold tracking-tight">Approval queue</h1>
      <p className="mb-6 text-sm" style={{ color: "var(--text-soft)" }}>
        Every AI answer waits here. Nothing is sent until you approve it.
      </p>
      {isLoading ? (
        <div className="space-y-2">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-24" />)}</div>
      ) : !data?.length ? (
        <EmptyState icon="🎉" title="Queue is clear" hint="No answers are waiting for review." />
      ) : (
        <div className="space-y-3">
          {data.map((d) => (
            <QueueCard key={d.id} d={d} open={selected === d.id} onToggle={() => setSelected(selected === d.id ? null : d.id)} onDone={() => { setSelected(null); qc.invalidateQueries({ queryKey: ["queue"] }); qc.invalidateQueries({ queryKey: ["stats"] }); }} />
          ))}
        </div>
      )}
    </div>
  );
}

function QueueCard({ d, open, onToggle, onDone }: { d: QueueDraft; open: boolean; onToggle: () => void; onDone: () => void }) {
  const [dirty, setDirty] = useState(false);
  function toggle() {
    if (open && dirty && !window.confirm("You have unsaved changes. Discard them?")) return;
    onToggle();
  }
  return (
    <Card>
      <button onClick={toggle} className="w-full text-left">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="mb-1 text-xs" style={{ color: "var(--text-soft)" }}>{submittedOn(d.questionMessage.createdAt)}</div>
            <div className="line-clamp-2 text-[15px] font-medium">{d.questionMessage.body}</div>
            <div className="mt-1 text-xs" style={{ color: "var(--text-soft)" }}>{d.doubt.student.name} · {d.doubt.student.email}</div>
            <SlaInfo sla={d.sla} />
          </div>
          <div className="flex shrink-0 flex-col items-end gap-1">
            {d.isClarification ? <Badge tone="blue">Clarification</Badge> : d.evidenceSufficient ? <Badge tone="green">Course-backed</Badge> : <Badge tone="amber">General</Badge>}
            <span className="text-xs" style={{ color: "var(--text-soft)" }}>conf {Math.round(d.confidence * 100)}%</span>
          </div>
        </div>
      </button>
      {open && <DraftEditor id={d.id} onDone={onDone} onDirty={setDirty} />}
    </Card>
  );
}

const PLACEHOLDER = "Write your answer here. Explain the concept in your own words, provide examples, or paste your response…";

function DraftEditor({ id, onDone, onDirty }: { id: string; onDone: () => void; onDirty: (d: boolean) => void }) {
  const toast = useToast();
  const qc = useQueryClient();
  const { data, isLoading } = useQuery({
    queryKey: ["draft", id],
    queryFn: async () => (await api.get<{ draft: DraftDetail }>(`/admin/drafts/${id}`)).draft,
  });
  // The editor holds the admin's working answer (editedText), NOT the original AI
  // draft — the two are kept separate. Starts from a saved draft, else blank.
  const [answer, setAnswer] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [lightbox, setLightbox] = useState<string | null>(null);
  const [detailsMode, setDetailsMode] = useState(false);
  const [detailsMsg, setDetailsMsg] = useState("");

  const saved = data?.editedText ?? "";
  const current = answer ?? saved;
  const dirty = answer !== null && answer !== saved;
  useEffect(() => { onDirty(dirty); }, [dirty, onDirty]);

  async function act(kind: "approve" | "reject" | "request-details") {
    if (kind === "request-details" && !detailsMsg.trim()) {
      toast("Write what details you need from the student.", "error");
      return;
    }
    setBusy(kind);
    try {
      if (kind === "approve") {
        await api.post(`/admin/drafts/${id}/approve`, current.trim() ? { editedText: current } : {});
        toast("Approved and sent.", "success");
      } else if (kind === "reject") {
        await api.post(`/admin/drafts/${id}/reject`, {});
        toast("Rejected.", "info");
      } else {
        await api.post(`/admin/drafts/${id}/request-details`, { message: detailsMsg });
        toast("Request for details sent to the student.", "success");
      }
      setAnswer(null);
      onDone();
    } catch (err) {
      toast(err instanceof ApiError ? err.message : "Action failed", "error");
    } finally {
      setBusy(null);
    }
  }

  async function saveDraft() {
    setBusy("save");
    try {
      await api.post(`/admin/drafts/${id}/save`, { editedText: current });
      toast("Draft saved.", "success");
      await qc.invalidateQueries({ queryKey: ["draft", id] });
      setAnswer(null); // re-sync to the saved value
    } catch (err) {
      toast(err instanceof ApiError ? err.message : "Could not save", "error");
    } finally {
      setBusy(null);
    }
  }

  // Enhancement is persisted server-side (editedText := enhanced, with a snapshot in
  // preEnhanceText for Undo), so the enhanced text — not the original typed text — is
  // what Approve & Send delivers, even after a refresh/logout. On Groq failure the
  // typed text is already saved, so nothing is lost.
  async function enhance() {
    if (!current.trim()) {
      toast("Please write an answer before using AI enhancement.", "error");
      return;
    }
    setBusy("enhance");
    try {
      await api.post<{ enhanced: string }>(`/admin/drafts/${id}/enhance`, { text: current });
      await qc.invalidateQueries({ queryKey: ["draft", id] });
      setAnswer(null); // resync editor to the persisted enhanced text
      toast("Enhanced and saved. Review and edit as needed.", "success");
    } catch (err) {
      toast(err instanceof ApiError ? err.message : "Enhancement failed", "error");
    } finally {
      setBusy(null);
    }
  }

  async function undoEnhance() {
    setBusy("undo");
    try {
      await api.post(`/admin/drafts/${id}/undo-enhance`, {});
      await qc.invalidateQueries({ queryKey: ["draft", id] });
      setAnswer(null); // resync to the restored pre-enhancement text
      toast("Reverted to your original answer.", "info");
    } catch (err) {
      toast(err instanceof ApiError ? err.message : "Could not undo", "error");
    } finally {
      setBusy(null);
    }
  }

  if (isLoading || !data) return <div className="mt-4"><Skeleton className="h-32" /></div>;
  const att = data.questionMessage.attachments?.[0];
  const imgSrc = att ? `/api/doubts/attachments/${att.id}` : "";
  const label = "mb-1.5 text-[13px] font-medium";

  return (
    <div className="mt-4 space-y-4 border-t pt-4" style={{ borderColor: "var(--border)" }}>
      {/* STUDENT QUESTION (read-only) */}
      <div>
        <div className={label} style={{ color: "var(--text-soft)" }}>Student question — {data.doubt.student.name}</div>
        <div className="rounded-xl p-3 text-sm" style={{ background: "var(--surface-2)", border: "1px solid var(--border)" }}>
          <div className="mb-1.5 text-xs" style={{ color: "var(--text-soft)" }}>{submittedOn(data.questionMessage.createdAt)}</div>
          <div className="whitespace-pre-wrap">{data.questionMessage.body}</div>
          {att && (
            <button onClick={() => setLightbox(imgSrc)} className="mt-2 block" title="Click to enlarge">
              <img src={imgSrc} alt="Student's attachment" className="max-h-40 rounded-lg object-contain" />
              {att.status === "UNREADABLE" && <Badge tone="red">Unreadable</Badge>}
            </button>
          )}
          {att?.ocrText && <p className="mt-2 text-xs" style={{ color: "var(--text-soft)" }}>OCR: {att.ocrText}</p>}
        </div>
      </div>

      {data.doubt.messages.length > 1 && (
        <div>
          <div className={label} style={{ color: "var(--text-soft)" }}>Conversation so far</div>
          <div className="space-y-1.5 rounded-xl p-2" style={{ background: "var(--surface-2)" }}>
            {data.doubt.messages.map((m) => (
              <div key={m.id} className={`flex ${m.sender === "STUDENT" ? "justify-end" : "justify-start"}`}>
                <div className="max-w-[85%] whitespace-pre-wrap rounded-lg px-3 py-1.5 text-sm"
                  style={m.sender === "STUDENT" ? { background: "var(--color-brand)", color: "#fff" } : { background: "var(--surface)", border: "1px solid var(--border)" }}>
                  {m.attachments?.map((a) => (
                    <img key={a.id} src={`/api/doubts/attachments/${a.id}`} alt={a.originalName}
                      onClick={() => setLightbox(`/api/doubts/attachments/${a.id}`)} className="mb-1 max-h-40 cursor-pointer rounded-md object-contain" />
                  ))}
                  {m.body}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* ORIGINAL AI DRAFT (read-only) */}
      {data.answerText && (
        <div>
          <div className="mb-1.5 flex items-center justify-between">
            <span className="text-[13px] font-medium" style={{ color: "var(--text-soft)" }}>Original AI draft</span>
            <button onClick={() => setAnswer(data.answerText ?? "")} className="text-xs" style={{ color: "var(--color-brand)" }}>Use as starting point</button>
          </div>
          <div className="whitespace-pre-wrap rounded-xl p-3 text-sm" style={{ background: "var(--surface-2)", border: "1px solid var(--border)", color: "var(--text-soft)" }}>{data.answerText}</div>
        </div>
      )}

      {data.citations.length > 0 && (
        <div>
          <div className={label} style={{ color: "var(--text-soft)" }}>Source evidence ({data.citations.length})</div>
          <div className="space-y-1.5">
            {data.citations.map((c) => (
              <div key={c.id} className="rounded-lg p-2 text-xs" style={{ background: "var(--surface-2)" }}>
                <span className="opacity-60">score {c.score.toFixed(2)} · </span>{c.snippet}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* WRITE YOUR ANSWER */}
      <div>
        <div className="mb-1.5 flex items-center justify-between">
          <span className="text-[13px] font-medium">Write your answer</span>
          <span className="text-xs" style={{ color: "var(--text-soft)" }}>{current.length} chars{dirty ? " · unsaved" : ""}</span>
        </div>
        <Textarea rows={7} value={current} onChange={(e) => setAnswer(e.target.value)} placeholder={PLACEHOLDER} />
        <div className="mt-2 flex flex-wrap gap-2">
          <Button onClick={enhance} loading={busy === "enhance"} disabled={busy !== null}>Enhance with AI</Button>
          <Button variant="secondary" onClick={saveDraft} loading={busy === "save"}>Save draft</Button>
          {data.preEnhanceText !== null && (
            <Button variant="secondary" onClick={undoEnhance} loading={busy === "undo"} disabled={busy !== null}>Undo enhancement</Button>
          )}
          <Button variant="secondary" onClick={() => { if (window.confirm("Clear the answer editor? The student question is kept.")) setAnswer(""); }}>Clear</Button>
        </div>
      </div>

      {detailsMode && (
        <div className="rounded-xl p-3" style={{ background: "var(--surface-2)", border: "1px solid var(--border)" }}>
          <div className={label} style={{ color: "var(--text-soft)" }}>Ask the student for more details</div>
          <Textarea rows={3} value={detailsMsg} onChange={(e) => setDetailsMsg(e.target.value)} placeholder="e.g. Could you share which campaign or screenshot you mean?" />
          <div className="mt-2 flex gap-2">
            <Button onClick={() => act("request-details")} loading={busy === "request-details"}>Send request</Button>
            <Button variant="secondary" onClick={() => setDetailsMode(false)}>Cancel</Button>
          </div>
        </div>
      )}

      {/* APPROVE / REQUEST / REJECT */}
      <div className="flex flex-wrap gap-2 border-t pt-3" style={{ borderColor: "var(--border)" }}>
        <Button onClick={() => act("approve")} loading={busy === "approve"} disabled={busy !== null}>Approve &amp; send</Button>
        {!detailsMode && <Button variant="secondary" onClick={() => setDetailsMode(true)}>Request more details</Button>}
        <Button variant="danger" onClick={() => act("reject")} loading={busy === "reject"}>Reject</Button>
      </div>

      {lightbox && (
        <div onClick={() => setLightbox(null)} className="fixed inset-0 z-50 flex items-center justify-center p-6" style={{ background: "rgba(0,0,0,.8)" }}>
          <img src={lightbox} alt="Attachment" className="max-h-[90vh] max-w-full rounded-lg object-contain" />
          <button className="absolute right-4 top-4 text-2xl text-white" aria-label="Close">×</button>
        </div>
      )}
    </div>
  );
}
