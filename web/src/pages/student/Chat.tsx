import { useState, useRef, useEffect } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api, ApiError } from "../../lib/api";
import { useAuth } from "../../lib/auth";
import { useToast } from "../../lib/toast";
import { useDropzone } from "../../lib/useDropzone";
import { Button, Textarea, Badge, Spinner, EmptyState, Skeleton } from "../../components/ui";
import AccountSettings from "../../components/AccountSettings";
import { fmtRemaining, fmtDeadlineIST } from "../../lib/time";

interface DoubtSummary { id: string; title: string; status: string; updatedAt: string; createdAt?: string; responseDeadlineAt?: string | null; deliveredAt?: string | null; }
interface Attachment { id: string; mimeType: string; originalName: string; status: string; }
interface Message { id: string; sender: "STUDENT" | "TUTOR" | "SYSTEM"; kind: string; body: string; createdAt: string; attachments?: Attachment[]; }
interface DoubtDetail { id: string; title: string; status: string; messages: Message[]; createdAt?: string; responseDeadlineAt?: string | null; deliveredAt?: string | null; }

const statusTone: Record<string, "amber" | "green" | "blue" | "neutral"> = {
  OPEN: "amber", AWAITING_STUDENT: "blue", ANSWERED: "green", CLOSED: "neutral",
};
const statusLabel: Record<string, string> = {
  OPEN: "Awaiting answer", AWAITING_STUDENT: "Your turn", ANSWERED: "Answered", CLOSED: "Closed",
};

export default function Chat() {
  const { user, logout } = useAuth();
  const [settingsOpen, setSettingsOpen] = useState(false);
  const qc = useQueryClient();
  const [selected, setSelected] = useState<string | "new" | null>(null);
  // Land directly in the chat (composer visible) like a messaging app.
  const [mobileThread, setMobileThread] = useState(true);
  // Confirmation popup shown right after a successful submission.
  const [justSubmitted, setJustSubmitted] = useState<{ deadline: string | null } | null>(null);

  const { data: list, isLoading } = useQuery({
    queryKey: ["doubts"],
    queryFn: async () => (await api.get<{ doubts: DoubtSummary[] }>("/doubts")).doubts,
    refetchInterval: 8000,
  });

  useEffect(() => {
    // Default to the most recent doubt, or a ready-to-type composer when there are none.
    if (selected === null && list) setSelected(list.length ? list[0]!.id : "new");
  }, [list, selected]);

  return (
    <div className="mx-auto flex h-full max-w-5xl flex-col">
      <header className="flex items-center justify-between px-4 py-3" style={{ borderBottom: "1px solid var(--border)" }}>
        <div className="flex items-center gap-2">
          <div className="flex h-8 w-8 items-center justify-center overflow-hidden rounded-lg bg-white">
            <img src="/logo.webp" alt="Adways Academy" className="h-6 w-6 object-contain" />
          </div>
          <span className="font-semibold">Doubts</span>
        </div>
        <div className="flex items-center gap-3">
          <span className="hidden text-sm sm:inline" style={{ color: "var(--text-soft)" }}>{user?.name}</span>
          <Button variant="ghost" onClick={() => setSettingsOpen(true)}>Settings</Button>
          <Button variant="ghost" onClick={() => logout()}>Sign out</Button>
        </div>
      </header>

      {user?.access?.state === "EXPIRING_SOON" && (
        <div className="px-4 py-2 text-center text-sm" style={{ borderBottom: "1px solid var(--border)", background: "color-mix(in srgb, #f59e0b 14%, var(--surface))", color: "var(--text)" }}>
          Your access expires in {user.access.remainingDays ?? 0} day{(user.access.remainingDays ?? 0) === 1 ? "" : "s"}. Contact your administrator to extend it.
        </div>
      )}
      {user && user.role === "STUDENT" && !user.phone && <WhatsAppNumberBanner />}
      {settingsOpen && <AccountSettings onClose={() => setSettingsOpen(false)} />}
      {justSubmitted && <SubmittedPopup deadline={justSubmitted.deadline} onClose={() => setJustSubmitted(null)} />}

      <div className="grid flex-1 overflow-hidden md:grid-cols-[300px_1fr]">
        {/* Doubt list */}
        <aside className={`flex-col overflow-y-auto p-3 ${mobileThread ? "hidden" : "flex"} md:flex`} style={{ borderRight: "1px solid var(--border)" }}>
          <Button className="mb-3 w-full" onClick={() => { setSelected("new"); setMobileThread(true); }}>+ New doubt</Button>
          {isLoading ? (
            <div className="space-y-2">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-16" />)}</div>
          ) : !list?.length ? (
            <EmptyState icon="💬" title="No doubts yet" hint="Ask your first question." />
          ) : (
            list.map((d) => (
              <button
                key={d.id}
                onClick={() => { setSelected(d.id); setMobileThread(true); }}
                className="mb-1.5 rounded-xl p-3 text-left transition"
                style={{ background: selected === d.id ? "var(--surface-2)" : "transparent" }}
              >
                <div className="line-clamp-1 text-sm font-medium">{d.title}</div>
                <div className="mt-1"><Badge tone={statusTone[d.status]}>{statusLabel[d.status]}</Badge></div>
              </button>
            ))
          )}
        </aside>

        {/* Thread — always shows a composer; defaults to a new-doubt composer. */}
        <section className={`flex-col overflow-hidden ${mobileThread ? "flex" : "hidden"} md:flex`}>
          {selected && selected !== "new" ? (
            <Thread doubtId={selected} onBack={() => setMobileThread(false)} />
          ) : (
            <NewDoubt
              onBack={() => setMobileThread(false)}
              onCreated={(id, deadline) => { qc.invalidateQueries({ queryKey: ["doubts"] }); setSelected(id); setJustSubmitted({ deadline }); }}
            />
          )}
        </section>
      </div>
    </div>
  );
}

// Asks students without a WhatsApp number on file to add one, so tutor answers
// can also be delivered to them on WhatsApp.
function WhatsAppNumberBanner() {
  const { refresh } = useAuth();
  const toast = useToast();
  const [phone, setPhone] = useState("");
  const [busy, setBusy] = useState(false);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      await api.post("/auth/phone", { phone });
      toast("WhatsApp number saved. Answers will also reach you on WhatsApp.", "success");
      refresh();
    } catch (err) {
      toast(err instanceof ApiError ? err.message : "Could not save the number", "error");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={save} className="flex flex-wrap items-center gap-2 px-4 py-3 text-sm" style={{ borderBottom: "1px solid var(--border)", background: "var(--surface-2)" }}>
      <span className="min-w-[200px] flex-1" style={{ color: "var(--text-soft)" }}>
        Add your WhatsApp number to get tutor answers on WhatsApp too.
      </span>
      <input
        type="tel"
        inputMode="tel"
        autoComplete="tel"
        required
        value={phone}
        onChange={(e) => setPhone(e.target.value)}
        placeholder="+91 98765 43210"
        aria-label="WhatsApp number"
        className="w-48 rounded-xl px-3 py-2 text-[15px] outline-none focus:ring-2 focus:ring-[var(--color-brand)]/40"
        style={{ background: "var(--surface)", border: "1px solid var(--border)", color: "var(--text)" }}
      />
      <Button type="submit" loading={busy}>Save</Button>
    </form>
  );
}

function Composer({ onSend, disabled }: { onSend: (body: string, image: File | null) => Promise<void>; disabled?: boolean }) {
  const [body, setBody] = useState("");
  const [image, setImage] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const toast = useToast();
  const { dragging, dropProps } = useDropzone(
    (f) => {
      if (f.type.startsWith("image/")) setImage(f);
      else toast("Only image files can be attached here.", "error");
    },
    (f) => f.type.startsWith("image/"),
  );

  async function send() {
    if (!body.trim() && !image) return;
    setBusy(true);
    try {
      await onSend(body, image);
      setBody("");
      setImage(null);
      if (fileRef.current) fileRef.current.value = "";
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="relative p-3" style={{ borderTop: "1px solid var(--border)" }} {...dropProps}>
      {dragging && (
        <div className="absolute inset-0 z-10 m-2 flex items-center justify-center rounded-2xl border-2 border-dashed text-sm font-medium"
          style={{ borderColor: "var(--color-brand)", background: "color-mix(in srgb, var(--color-brand) 10%, var(--surface))", color: "var(--color-brand)" }}>
          Drop image to attach
        </div>
      )}
      {image && (
        <div className="mb-2 flex items-center gap-2 text-sm" style={{ color: "var(--text-soft)" }}>
          📎 {image.name}
          <button onClick={() => { setImage(null); if (fileRef.current) fileRef.current.value = ""; }} className="text-red-500">remove</button>
        </div>
      )}
      <div className="flex items-end gap-2">
        <button
          onClick={() => fileRef.current?.click()}
          className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-xl"
          style={{ background: "var(--surface-2)", border: "1px solid var(--border)" }}
          title="Attach a photo"
        >📷</button>
        <input ref={fileRef} type="file" accept="image/jpeg,image/png,image/webp" className="hidden" onChange={(e) => setImage(e.target.files?.[0] ?? null)} />
        <Textarea
          rows={1}
          value={body}
          disabled={disabled}
          onChange={(e) => setBody(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); send(); } }}
          placeholder="Type your doubt…"
          className="flex-1"
        />
        <Button onClick={send} loading={busy} disabled={disabled} className="h-11 shrink-0">Send</Button>
      </div>
    </div>
  );
}

function NewDoubt({ onCreated, onBack }: { onCreated: (id: string, deadline: string | null) => void; onBack: () => void }) {
  const toast = useToast();
  async function create(body: string, image: File | null) {
    try {
      const form = new FormData();
      form.append("body", body);
      if (image) form.append("image", image);
      const res = await api.post<{ doubt: { id: string; responseDeadlineAt?: string | null } }>("/doubts", form);
      toast("Doubt submitted. A tutor will answer soon.", "success");
      onCreated(res.doubt.id, res.doubt.responseDeadlineAt ?? null);
    } catch (err) {
      toast(err instanceof ApiError ? err.message : "Could not submit", "error");
    }
  }
  return (
    <div className="flex h-full flex-col">
      <ThreadHeader title="New doubt" status="OPEN" onBack={onBack} />
      <div className="flex flex-1 items-center justify-center p-6 text-center">
        <EmptyState icon="✏️" title="Ask anything from your course" hint="Type a question or attach a photo of a problem." />
      </div>
      <Composer onSend={create} />
    </div>
  );
}

function Thread({ doubtId, onBack }: { doubtId: string; onBack: () => void }) {
  const toast = useToast();
  const qc = useQueryClient();
  const bottomRef = useRef<HTMLDivElement>(null);
  const { data, isLoading } = useQuery({
    queryKey: ["doubt", doubtId],
    queryFn: async () => (await api.get<{ doubt: DoubtDetail }>(`/doubts/${doubtId}`)).doubt,
    refetchInterval: 5000,
  });

  useEffect(() => { bottomRef.current?.scrollIntoView({ behavior: "smooth" }); }, [data?.messages.length]);

  async function send(body: string, image: File | null) {
    try {
      const form = new FormData();
      form.append("body", body);
      if (image) form.append("image", image);
      await api.post(`/doubts/${doubtId}/messages`, form);
      qc.invalidateQueries({ queryKey: ["doubt", doubtId] });
      qc.invalidateQueries({ queryKey: ["doubts"] });
    } catch (err) {
      toast(err instanceof ApiError ? err.message : "Could not send", "error");
    }
  }

  return (
    <div className="flex h-full flex-col">
      <ThreadHeader title={data?.title ?? "…"} status={data?.status ?? "OPEN"} onBack={onBack} />
      {data && (
        <CountdownBanner deadline={data.responseDeadlineAt} delivered={data.deliveredAt} status={data.status} />
      )}
      <div className="flex-1 space-y-3 overflow-y-auto p-4">
        {isLoading ? (
          <Skeleton className="h-16 w-2/3" />
        ) : (
          data?.messages.map((m) => <Bubble key={m.id} m={m} />)
        )}
        {data?.status === "OPEN" && (
          <div className="flex items-center gap-2 text-sm" style={{ color: "var(--text-soft)" }}>
            <Spinner size={14} /> A tutor is reviewing your doubt…
          </div>
        )}
        <div ref={bottomRef} />
      </div>
      <Composer onSend={send} />
    </div>
  );
}

function ThreadHeader({ title, status, onBack }: { title: string; status: string; onBack: () => void }) {
  return (
    <div className="flex items-center gap-2 px-4 py-3" style={{ borderBottom: "1px solid var(--border)" }}>
      <button onClick={onBack} className="md:hidden" style={{ color: "var(--color-brand)" }}>‹ Back</button>
      <div className="line-clamp-1 flex-1 font-medium">{title}</div>
      <Badge tone={statusTone[status]}>{statusLabel[status]}</Badge>
    </div>
  );
}

// Re-render every second while active (so the countdown ticks). Stops when done.
function useTick(active: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [active]);
  return now;
}

// A doubt is complete once a tutor response has been delivered to the portal
// (deliveredAt / ANSWERED / AWAITING_STUDENT / CLOSED) — approval alone never counts.
function isDelivered(status?: string, delivered?: string | null): boolean {
  return Boolean(delivered) || status === "ANSWERED" || status === "AWAITING_STUDENT" || status === "CLOSED";
}

// Live countdown shown in the thread header, driven by the backend deadline so it is
// identical across devices and survives refresh/logout. Styled as a prominent,
// coloured status bar so students actually notice it.
function CountdownBanner({ deadline, delivered, status }: { deadline?: string | null; delivered?: string | null; status?: string }) {
  const done = isDelivered(status, delivered);
  const now = useTick(!done && Boolean(deadline));
  if (!deadline) return null;

  const remaining = done ? 0 : new Date(deadline).getTime() - now;
  // Three states: answered (green), overdue (amber), counting down (brand).
  let accent: string;
  let icon: string;
  let label: string;
  let value: string | null;
  if (done) {
    accent = "#10b981"; icon = "✓"; label = "Your question has been answered."; value = null;
  } else if (remaining <= 0) {
    accent = "#f59e0b"; icon = "⏳"; label = "Taking longer than expected — our team is on it."; value = null;
  } else {
    accent = "var(--color-brand)"; icon = "⏳"; label = "Answer expected in"; value = fmtRemaining(remaining);
  }

  return (
    <div
      className="flex items-center justify-center gap-2 px-4 py-3 text-center text-[15px] font-medium"
      style={{
        borderBottom: `1px solid var(--border)`,
        borderLeft: `4px solid ${accent}`,
        background: `color-mix(in srgb, ${accent} 16%, var(--surface))`,
        color: "var(--text)",
      }}
    >
      <span aria-hidden className="text-lg leading-none">{icon}</span>
      <span>{label}</span>
      {value && (
        <span className="rounded-lg px-2 py-0.5 font-semibold tabular-nums" style={{ background: accent, color: "#fff" }}>
          {value}
        </span>
      )}
    </div>
  );
}

// Confirmation popup shown immediately after a successful submission.
function SubmittedPopup({ deadline, onClose }: { deadline: string | null; onClose: () => void }) {
  const now = useTick(Boolean(deadline));
  const remaining = deadline ? new Date(deadline).getTime() - now : 0;
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4" style={{ background: "rgba(0,0,0,.45)" }} onClick={onClose}>
      <div className="w-full max-w-md rounded-2xl p-6 text-center" style={{ background: "var(--surface)", boxShadow: "var(--shadow)" }} onClick={(e) => e.stopPropagation()}>
        <div className="mb-2 text-3xl">✅</div>
        <h2 className="text-lg font-semibold">Your question has been received!</h2>
        <p className="mt-2 text-sm" style={{ color: "var(--text-soft)" }}>
          Our admin will review your question and provide an answer within 48 hours, excluding Saturdays and Sundays.
        </p>
        {deadline && (
          <>
            <p className="mt-4 text-sm" style={{ color: "var(--text-soft)" }}>Your expected response time:</p>
            <div className="mt-1 text-lg font-semibold tabular-nums" style={{ color: "var(--color-brand)" }}>
              {remaining > 0 ? fmtRemaining(remaining) : "Being reviewed now"}
            </div>
            <p className="mt-1 text-xs" style={{ color: "var(--text-soft)" }}>Expected by {fmtDeadlineIST(deadline)}</p>
          </>
        )}
        <p className="mt-4 text-sm" style={{ color: "var(--text-soft)" }}>Thank you for your patience.<br />Adways Academy Team</p>
        <Button className="mt-5 w-full" onClick={onClose}>Got it</Button>
      </div>
    </div>
  );
}

function Bubble({ m }: { m: Message }) {
  const mine = m.sender === "STUDENT";
  return (
    <div className={`flex ${mine ? "justify-end" : "justify-start"}`}>
      <div
        className="max-w-[80%] whitespace-pre-wrap rounded-2xl px-4 py-2.5 text-[15px]"
        style={mine ? { background: "var(--color-brand)", color: "#fff" } : { background: "var(--surface)", boxShadow: "var(--shadow)" }}
      >
        {m.attachments?.map((a) => (
          <a key={a.id} href={`/api/doubts/attachments/${a.id}`} target="_blank" rel="noreferrer" className="mb-1 block underline">
            📷 {a.originalName}
          </a>
        ))}
        {m.body}
      </div>
    </div>
  );
}
