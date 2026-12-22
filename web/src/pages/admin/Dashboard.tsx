import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { api } from "../../lib/api";
import { fmtSubmittedIST } from "../../lib/time";
import { Card, Button, Badge, Skeleton, EmptyState } from "../../components/ui";

interface Stats { pending: number; answeredToday: number; students: number; documents: number; approved: number; aiCostToday: number; aiBudget: number; }
interface RecentDoubt { id: string; doubtId: string; studentName: string; preview: string; createdAt: string; status: string; }

const STATUS: Record<string, { label: string; tone: "amber" | "blue" | "green" | "neutral" }> = {
  OPEN: { label: "Pending", tone: "amber" },
  AWAITING_STUDENT: { label: "Awaiting student", tone: "blue" },
  ANSWERED: { label: "Answered", tone: "green" },
  CLOSED: { label: "Closed", tone: "neutral" },
};

export default function Dashboard() {
  const { data, isLoading } = useQuery({
    queryKey: ["stats"],
    queryFn: async () => (await api.get<{ stats: Stats }>("/admin/stats")).stats,
    refetchInterval: 15000,
  });
  const { data: recent, isLoading: recentLoading } = useQuery({
    queryKey: ["recent-doubts"],
    queryFn: async () => (await api.get<{ doubts: RecentDoubt[] }>("/admin/recent-doubts")).doubts,
    refetchInterval: 15000,
  });

  const primary = [
    { label: "Pending approval", value: data?.pending, to: "/admin/queue", accent: true },
    { label: "Answered today", value: data?.answeredToday },
    { label: "Total students", value: data?.students, to: "/admin/students" },
    { label: "AI cost today", value: data ? `$${data.aiCostToday.toFixed(3)} / $${data.aiBudget}` : undefined },
  ];
  const secondary = [
    { label: "Course documents", value: data?.documents, to: "/admin/knowledge" },
    { label: "Approved answers", value: data?.approved, to: "/admin/knowledge" },
  ];

  return (
    <div className="max-w-5xl space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Overview</h1>
        <p className="mt-1 text-sm" style={{ color: "var(--text-soft)" }}>Everything at a glance.</p>
      </div>

      {/* Primary statistics */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {primary.map((t) => {
          const prominent = t.accent && (data?.pending ?? 0) > 0;
          const inner = (
            <Card className={`h-full ${prominent ? "ring-2 ring-[var(--color-brand)]" : ""}`}>
              <div className="text-sm" style={{ color: "var(--text-soft)" }}>{t.label}</div>
              {isLoading ? <Skeleton className="mt-2 h-9 w-20" /> : <div className="mt-1 text-3xl font-semibold tracking-tight" style={prominent ? { color: "var(--color-brand)" } : undefined}>{t.value ?? "—"}</div>}
            </Card>
          );
          return t.to ? <Link key={t.label} to={t.to} className="block">{inner}</Link> : <div key={t.label}>{inner}</div>;
        })}
      </div>

      {/* Recent student doubts */}
      <Card>
        <div className="mb-3 flex items-center justify-between">
          <div className="font-medium">Recent student doubts</div>
          <Link to="/admin/queue" className="text-sm" style={{ color: "var(--color-brand)" }}>View all</Link>
        </div>
        {recentLoading ? (
          <div className="space-y-2">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-14" />)}</div>
        ) : !recent?.length ? (
          <EmptyState icon="💬" title="No doubts yet" hint="New student questions will appear here." />
        ) : (
          <div className="divide-y" style={{ borderColor: "var(--border)" }}>
            {recent.map((d) => {
              const st = STATUS[d.status] ?? { label: d.status, tone: "neutral" as const };
              return (
                <div key={d.id} className="flex items-center justify-between gap-3 py-2.5">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="text-sm font-medium">{d.studentName}</span>
                      <Badge tone={st.tone}>{st.label}</Badge>
                    </div>
                    <div className="line-clamp-1 text-sm" style={{ color: "var(--text-soft)" }}>{d.preview}</div>
                    <div className="mt-0.5 text-xs" style={{ color: "var(--text-soft)" }}>{fmtSubmittedIST(d.createdAt)}</div>
                  </div>
                  <Link to="/admin/queue" className="shrink-0 rounded-full px-3 py-1.5 text-xs font-medium" style={{ background: "var(--surface-2)", color: "var(--text)" }}>View</Link>
                </div>
              );
            })}
          </div>
        )}
      </Card>

      {/* Secondary statistics */}
      <div className="grid grid-cols-2 gap-3 sm:max-w-md">
        {secondary.map((t) => (
          <Link key={t.label} to={t.to} className="block">
            <Card className="!p-3">
              <div className="text-xs" style={{ color: "var(--text-soft)" }}>{t.label}</div>
              {isLoading ? <Skeleton className="mt-1.5 h-6 w-12" /> : <div className="mt-0.5 text-xl font-semibold">{t.value ?? "—"}</div>}
            </Card>
          </Link>
        ))}
      </div>

      {/* Quick actions */}
      <div>
        <div className="mb-2 text-sm font-medium" style={{ color: "var(--text-soft)" }}>Quick actions</div>
        <div className="flex flex-wrap gap-2">
          <Link to="/admin/queue"><Button>Review pending doubts</Button></Link>
          <Link to="/admin/students"><Button variant="secondary">Add student</Button></Link>
          <Link to="/admin/knowledge"><Button variant="secondary">Upload course document</Button></Link>
        </div>
      </div>
    </div>
  );
}
