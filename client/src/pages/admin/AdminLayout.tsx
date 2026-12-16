import { useCallback, useEffect, useState } from "react";
import { NavLink, Outlet, useNavigate } from "react-router-dom";
import {
  ClipboardList,
  ExternalLink,
  Flag,
  Home,
  LayoutDashboard,
  LifeBuoy,
  LogOut,
  Menu,
  Shield,
  ShieldCheck,
  Users,
  X,
} from "lucide-react";
import { adminApi } from "../../adminApi";
import { useAdminAuth } from "../../adminAuth";
import { AdminSocketProvider, useAdminLiveRefresh, useAdminSocketConnected } from "../../adminSocket";
import { useT } from "../../i18n";
import LangSwitch from "../../components/LangSwitch";
import { ThemeToggle } from "../../theme";

interface BadgeCounts {
  pendingListings: number;
  openReports: number;
  openTickets: number;
}

function AdminLayoutInner() {
  const t = useT();
  const { admin, signOutAdmin } = useAdminAuth();
  const liveConnected = useAdminSocketConnected();
  const navigate = useNavigate();
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [counts, setCounts] = useState<BadgeCounts>({
    pendingListings: 0,
    openReports: 0,
    openTickets: 0,
  });

  const refreshCounts = useCallback(() => {
    adminApi<{ counts: BadgeCounts }>("/stats")
      .then((res) => {
        if (res?.counts) {
          setCounts({
            pendingListings: res.counts.pendingListings ?? 0,
            openReports: res.counts.openReports ?? 0,
            openTickets: res.counts.openTickets ?? 0,
          });
        }
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    refreshCounts();
    const timer = window.setInterval(refreshCounts, 60000);
    const onRefresh = () => refreshCounts();
    window.addEventListener("admin:refresh-counts", onRefresh);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("admin:refresh-counts", onRefresh);
    };
  }, [refreshCounts]);

  useAdminLiveRefresh(["all"], refreshCounts);

  const navItems = [
    { to: "/admin", label: t("admin.nav.overview"), icon: LayoutDashboard, end: true, badge: 0 },
    { to: "/admin/listings", label: t("admin.nav.listings"), icon: Home, badge: counts.pendingListings },
    { to: "/admin/users", label: t("admin.nav.users"), icon: Users, badge: 0 },
    { to: "/admin/reports", label: t("admin.nav.reports"), icon: Flag, badge: counts.openReports },
    { to: "/admin/tickets", label: t("admin.nav.tickets"), icon: LifeBuoy, badge: counts.openTickets },
    { to: "/admin/admins", label: t("admin.nav.admins"), icon: Shield, badge: 0 },
    { to: "/admin/audit-logs", label: t("admin.nav.auditLogs"), icon: ClipboardList, badge: 0 },
  ];

  const linkClass = ({ isActive }: { isActive: boolean }) =>
    `flex items-center justify-between gap-2 rounded-xl px-3.5 py-2.5 text-sm font-medium transition ${
      isActive
        ? "bg-brand-600 text-white shadow-sm"
        : "text-slate-600 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-300 dark:hover:bg-slate-800 dark:hover:text-white"
    }`;

  return (
    <div className="flex min-h-screen bg-slate-50 dark:bg-slate-950">
      {/* Mobile backdrop */}
      {sidebarOpen && (
        <div
          className="fixed inset-0 z-40 bg-slate-950/60 backdrop-blur-sm lg:hidden"
          onClick={() => setSidebarOpen(false)}
        />
      )}

      {/* Sidebar */}
      <aside
        className={`fixed inset-y-0 left-0 z-50 flex w-64 flex-col border-r border-slate-200 bg-white transition-transform dark:border-slate-800 dark:bg-slate-900 lg:static lg:translate-x-0 ${
          sidebarOpen ? "translate-x-0" : "-translate-x-full"
        }`}
      >
        <div className="flex h-16 items-center justify-between border-b border-slate-200 px-4 dark:border-slate-800">
          <div className="flex items-center gap-2.5">
            <span className="grid h-9 w-9 place-items-center rounded-xl bg-brand-600 text-white shadow-sm">
              <ShieldCheck size={20} />
            </span>
            <div>
              <p className="text-sm font-bold leading-tight text-slate-900 dark:text-white">Mavi Site</p>
              <p className="text-[11px] font-semibold uppercase tracking-wider text-brand-600 dark:text-brand-400">
                {t("admin.panelTitle")}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setSidebarOpen(false)}
            className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 lg:hidden"
          >
            <X size={18} />
          </button>
        </div>

        <nav className="flex-1 space-y-1 overflow-y-auto p-3">
          {navItems.map((item) => {
            const Icon = item.icon;
            return (
              <NavLink
                key={item.to}
                to={item.to}
                end={item.end}
                onClick={() => setSidebarOpen(false)}
                className={linkClass}
              >
                {({ isActive }) => (
                  <>
                    <span className="flex items-center gap-2.5">
                      <Icon size={17} />
                      {item.label}
                    </span>
                    {item.badge > 0 && (
                      <span
                        className={`inline-flex min-w-[20px] items-center justify-center rounded-full px-1.5 py-0.5 text-[11px] font-bold leading-none ${
                          isActive
                            ? "bg-white/20 text-white"
                            : "bg-red-100 text-red-700 dark:bg-red-950/70 dark:text-red-300"
                        }`}
                      >
                        {item.badge > 99 ? "99+" : item.badge}
                      </span>
                    )}
                  </>
                )}
              </NavLink>
            );
          })}
        </nav>

        <div className="border-t border-slate-200 p-3 dark:border-slate-800">
          <div className="mb-2.5 rounded-xl bg-slate-50 px-3 py-2.5 dark:bg-slate-800/60">
            <p className="truncate text-xs font-semibold text-slate-900 dark:text-white">{admin?.name}</p>
            <p className="truncate text-[11px] text-slate-500 dark:text-slate-400">{admin?.email}</p>
          </div>
          <button
            type="button"
            onClick={() => {
              signOutAdmin();
              navigate("/admin/login");
            }}
            className="btn-danger btn-sm w-full"
          >
            <LogOut size={14} /> {t("admin.logout")}
          </button>
        </div>
      </aside>

      {/* Main content */}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 flex h-16 items-center justify-between gap-3 border-b border-slate-200 bg-white/90 px-4 backdrop-blur dark:border-slate-800 dark:bg-slate-900/90 sm:px-6">
          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={() => setSidebarOpen(true)}
              className="rounded-lg p-2 text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800 lg:hidden"
              aria-label={t("admin.menu")}
            >
              <Menu size={20} />
            </button>
            <span className="hidden items-center gap-1.5 rounded-full bg-emerald-50 px-2.5 py-1 text-xs font-semibold text-emerald-700 ring-1 ring-emerald-200 dark:bg-emerald-500/10 dark:text-emerald-300 dark:ring-emerald-500/30 sm:inline-flex">
              <span className={`h-2 w-2 rounded-full ${liveConnected ? "bg-emerald-500 animate-pulse" : "bg-slate-400"}`} />
              {t("admin.sessionActive")}
            </span>
          </div>

          <div className="flex items-center gap-2">
            <a
              href="/"
              target="_blank"
              rel="noreferrer"
              className="btn-secondary btn-sm"
            >
              <ExternalLink size={14} /> <span className="hidden sm:inline">{t("admin.openSite")}</span>
            </a>
            <ThemeToggle />
            <LangSwitch />
          </div>
        </header>

        <main className="flex-1 p-4 sm:p-6 lg:p-8">
          <Outlet />
        </main>
      </div>
    </div>
  );
}

export default function AdminLayout() {
  return (
    <AdminSocketProvider>
      <AdminLayoutInner />
    </AdminSocketProvider>
  );
}
