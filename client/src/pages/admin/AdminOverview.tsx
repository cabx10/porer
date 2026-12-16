import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { ArrowRight, Ban, CheckCircle2, ClipboardList, Clock, Flag, LifeBuoy, Shield, Users } from "lucide-react";
import { adminApi } from "../../adminApi";
import { useAdminLiveRefresh } from "../../adminSocket";
import { AdminAuditLogItem } from "../../types";
import { formatDateTime, useT } from "../../i18n";
import { PageLoader } from "../../components/ui";

interface StatsResponse {
  counts: {
    pendingListings: number;
    approvedListings: number;
    rejectedListings: number;
    totalUsers: number;
    activeBans: number;
    openTickets: number;
    banAppealTickets: number;
    openReports: number;
    adminCount: number;
  };
  recentLogs: AdminAuditLogItem[];
}

export default function AdminOverview() {
  const t = useT();
  const [data, setData] = useState<StatsResponse | null>(null);

  const load = useCallback(() => {
    adminApi<StatsResponse>("/stats")
      .then(setData)
      .catch(() => {});
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  useAdminLiveRefresh(["all"], load);

  if (!data) return <PageLoader />;

  const c = data.counts;
  const cards = [
    {
      label: t("admin.overview.pendingListings"),
      value: c.pendingListings,
      to: "/admin/listings?status=PENDING",
      icon: Clock,
      color: "bg-amber-50 text-amber-700 dark:bg-amber-500/10 dark:text-amber-300",
    },
    {
      label: t("admin.overview.openReports"),
      value: c.openReports,
      to: "/admin/reports",
      icon: Flag,
      color: "bg-red-50 text-red-700 dark:bg-red-500/10 dark:text-red-300",
    },
    {
      label: t("admin.overview.openTickets"),
      value: c.openTickets,
      sub: c.banAppealTickets > 0 ? t("admin.overview.banAppealsSub", { n: c.banAppealTickets }) : undefined,
      to: "/admin/tickets",
      icon: LifeBuoy,
      color: "bg-sky-50 text-sky-700 dark:bg-sky-500/10 dark:text-sky-300",
    },
    {
      label: t("admin.overview.activeBans"),
      value: c.activeBans,
      to: "/admin/users?filter=BANNED",
      icon: Ban,
      color: "bg-rose-50 text-rose-700 dark:bg-rose-500/10 dark:text-rose-300",
    },
    {
      label: t("admin.overview.approvedListings"),
      value: c.approvedListings,
      to: "/admin/listings?status=APPROVED",
      icon: CheckCircle2,
      color: "bg-emerald-50 text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-300",
    },
    {
      label: t("admin.overview.totalUsers"),
      value: c.totalUsers,
      sub: t("admin.overview.adminCountSub", { n: c.adminCount }),
      to: "/admin/users",
      icon: Users,
      color: "bg-brand-50 text-brand-700 dark:bg-brand-500/10 dark:text-brand-300",
    },
  ];

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-white">{t("admin.overview.title")}</h1>
        <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">{t("admin.overview.subtitle")}</p>
      </div>

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
        {cards.map((card) => {
          const Icon = card.icon;
          return (
            <Link
              key={card.to}
              to={card.to}
              className="card group flex items-center justify-between p-5 transition hover:border-brand-300 dark:hover:border-brand-700"
            >
              <div>
                <p className="text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                  {card.label}
                </p>
                <p className="mt-2 text-3xl font-bold text-slate-900 dark:text-white">{card.value}</p>
                {card.sub && <p className="mt-1 text-xs font-medium text-brand-600 dark:text-brand-400">{card.sub}</p>}
              </div>
              <div className={`grid h-12 w-12 place-items-center rounded-2xl ${card.color}`}>
                <Icon size={22} />
              </div>
            </Link>
          );
        })}
      </div>

      <div className="card overflow-hidden">
        <div className="flex items-center justify-between border-b border-slate-100 px-5 py-4 dark:border-slate-800">
          <h2 className="flex items-center gap-2 font-semibold text-slate-900 dark:text-white">
            <ClipboardList size={18} className="text-brand-600" /> {t("admin.overview.recentLogs")}
          </h2>
          <Link
            to="/admin/audit-logs"
            className="inline-flex items-center gap-1 text-xs font-semibold text-brand-700 hover:underline dark:text-brand-300"
          >
            {t("admin.overview.viewAll")} <ArrowRight size={13} />
          </Link>
        </div>

        {data.recentLogs.length === 0 ? (
          <p className="p-6 text-center text-sm text-slate-500 dark:text-slate-400">{t("admin.overview.noLogs")}</p>
        ) : (
          <div className="divide-y divide-slate-100 dark:divide-slate-800">
            {data.recentLogs.map((log) => (
              <div key={log.id} className="flex flex-col gap-1 px-5 py-3.5 sm:flex-row sm:items-center sm:justify-between">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="rounded-md bg-slate-100 px-2 py-0.5 font-mono text-[11px] font-semibold text-slate-700 dark:bg-slate-800 dark:text-slate-300">
                      {log.action}
                    </span>
                    <span className="text-sm font-medium text-slate-900 dark:text-white">{log.summary}</span>
                  </div>
                  <p className="mt-0.5 flex items-center gap-1 text-xs text-slate-500 dark:text-slate-400">
                    <Shield size={11} /> {log.admin.name} ({log.admin.email})
                  </p>
                </div>
                <span className="shrink-0 text-xs text-slate-400">{formatDateTime(log.createdAt, t.lang)}</span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
