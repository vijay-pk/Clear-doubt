import { useState } from "react";
import { NavLink, Outlet } from "react-router-dom";
import { useAuth } from "../../lib/auth";
import { Button } from "../../components/ui";
import AccountSettings from "../../components/AccountSettings";

interface NavItem { to: string; label: string; icon: string; end?: boolean }

const MAIN: NavItem[] = [
  { to: "/admin", label: "Overview", icon: "◎", end: true },
  { to: "/admin/queue", label: "Approval queue", icon: "✓" },
  { to: "/admin/students", label: "Students", icon: "🎓" },
  { to: "/admin/knowledge", label: "Knowledge", icon: "📚" },
];
const ADMIN: NavItem[] = [
  { to: "/admin/delivery", label: "Delivery", icon: "📤" },
  { to: "/admin/settings", label: "Settings", icon: "⚙︎" },
  { to: "/admin/users", label: "Users", icon: "👥" },
  { to: "/admin/audit", label: "Audit", icon: "🧾" },
];
// Mobile bottom bar: the four main sections + Settings.
const MOBILE: NavItem[] = [...MAIN, ADMIN[1]!];

function Item({ n }: { n: NavItem }) {
  return (
    <NavLink
      to={n.to}
      end={n.end}
      className="flex items-center gap-3 rounded-xl px-3 py-2 text-sm font-medium transition"
      style={({ isActive }) => (isActive ? { background: "var(--surface)", boxShadow: "var(--shadow)", color: "var(--text)" } : { color: "var(--text-soft)" })}
    >
      <span className="w-5 text-center">{n.icon}</span>
      {n.label}
    </NavLink>
  );
}

export default function AdminLayout() {
  const { user, logout } = useAuth();
  const [accountOpen, setAccountOpen] = useState(false);
  const [adminOpen, setAdminOpen] = useState(true);

  return (
    <div className="flex h-full flex-col md:flex-row">
      <aside className="hidden w-60 shrink-0 flex-col p-4 md:flex" style={{ borderRight: "1px solid var(--border)" }}>
        <div className="mb-6 flex items-center gap-2 px-2">
          <div className="flex h-8 w-8 items-center justify-center overflow-hidden rounded-lg bg-white">
            <img src="/logo.webp" alt="Adways Academy" className="h-6 w-6 object-contain" />
          </div>
          <span className="font-semibold">Adways Admin</span>
        </div>
        <nav className="flex-1 space-y-1">
          {MAIN.map((n) => <Item key={n.to} n={n} />)}

          <button
            onClick={() => setAdminOpen((v) => !v)}
            className="mt-4 flex w-full items-center justify-between px-3 py-1.5 text-[11px] font-semibold uppercase tracking-wide"
            style={{ color: "var(--text-soft)" }}
          >
            Administration
            <span className="text-xs">{adminOpen ? "▾" : "▸"}</span>
          </button>
          {adminOpen && <div className="space-y-1">{ADMIN.map((n) => <Item key={n.to} n={n} />)}</div>}
        </nav>

        <div className="mt-4 border-t pt-4 text-sm" style={{ borderColor: "var(--border)" }}>
          <div className="mb-2 px-2">
            <div className="font-medium">{user?.name}</div>
            <div className="text-xs" style={{ color: "var(--text-soft)" }}>{user?.role}</div>
          </div>
          <Button variant="ghost" className="w-full justify-start" onClick={() => setAccountOpen(true)}>My account</Button>
          <Button variant="ghost" className="w-full justify-start" onClick={() => logout()}>Sign out</Button>
        </div>
      </aside>

      {/* Mobile top bar */}
      <header className="flex items-center justify-between px-4 py-3 md:hidden" style={{ borderBottom: "1px solid var(--border)" }}>
        <div className="flex items-center gap-2">
          <div className="flex h-8 w-8 items-center justify-center overflow-hidden rounded-lg bg-white">
            <img src="/logo.webp" alt="Adways Academy" className="h-6 w-6 object-contain" />
          </div>
          <span className="font-semibold">Adways Admin</span>
        </div>
        <div className="flex items-center">
          <Button variant="ghost" onClick={() => setAccountOpen(true)}>My account</Button>
          <Button variant="ghost" onClick={() => logout()}>Sign out</Button>
        </div>
      </header>

      {accountOpen && <AccountSettings onClose={() => setAccountOpen(false)} />}

      <main className="flex-1 overflow-y-auto p-4 pb-24 md:p-8">
        <Outlet />
      </main>

      {/* Mobile bottom nav */}
      <nav className="fixed inset-x-0 bottom-0 z-40 flex justify-around border-t py-2 md:hidden" style={{ background: "var(--surface)", borderColor: "var(--border)" }}>
        {MOBILE.map((n) => (
          <NavLink key={n.to} to={n.to} end={n.end} className="flex flex-col items-center gap-0.5 px-2 text-[10px]"
            style={({ isActive }) => ({ color: isActive ? "var(--color-brand)" : "var(--text-soft)" })}>
            <span className="text-lg">{n.icon}</span>
            {n.label.split(" ")[0]}
          </NavLink>
        ))}
      </nav>
    </div>
  );
}
