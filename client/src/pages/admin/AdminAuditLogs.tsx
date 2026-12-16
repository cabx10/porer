import { useCallback, useEffect, useState } from "react";
import { ClipboardList, Search, Shield } from "lucide-react";
import toast from "react-hot-toast";
import { adminApi } from "../../adminApi";
import { useAdminLiveRefresh } from "../../adminSocket";
import { AdminAuditLogItem } from "../../types";
import { formatDateTime, useT } from "../../i18n";
import { PageLoader } from "../../components/ui";
import AdminPagination from "./AdminPagination";

const ACTION_VALUES = [
  "ALL",
  "LISTING_APPROVED",
  "LISTING_REJECTED",
  "LISTING_DELETED",
  "USER_WARNED",
  "USER_BANNED",
  "USER_UNBANNED",
  "TICKET_REPLIED",
  "TICKET_STATUS_CHANGED",
  "REPORT_UPDATED",
  "ADMIN_GRANTED",
  "ADMIN_REVOKED",
] as const;

interface AuditResponse {
  items: AdminAuditLogItem[];
  total: number;
  page: number;
  pages: number;
}

export default function AdminAuditLogs() {
  const t = useT();
  const [action, setAction] = useState("ALL");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [data, setData] = useState<AuditResponse | null>(null);

  const load = useCallback(() => {
    const q = new URLSearchParams({ action, limit: "50", page: String(page) });
    if (search.trim()) q.set("search", search.trim());
    adminApi<AuditResponse>(`/audit-logs?${q.toString()}`)
      .then(setData)
      .catch((e) => toast.error((e as Error).message));
  }, [action, search, page]);

  useEffect(() => {
    load();
  }, [action, page]);

  useAdminLiveRefresh(["all"], load);

  if (!data) return <PageLoader />;

  return (
    <div className="mx-auto max-w-6xl space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
            <ClipboardList size={22} className="text-brand-600" /> {t("admin.audit.title")}
          </h1>
          <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">{t("admin.audit.subtitle")}</p>
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (page === 1) load();
            else setPage(1);
          }}
          className="flex flex-wrap gap-2"
        >
          <select
            className="input w-48"
            value={action}
            onChange={(e) => {
              setAction(e.target.value);
              setPage(1);
            }}
          >
            {ACTION_VALUES.map((val) => (
              <option key={val} value={val}>
                {t(`admin.audit.action.${val}`)}
              </option>
            ))}
          </select>
          <div className="relative">
            <Search size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
            <input
              className="input w-56 pl-9"
              placeholder={t("admin.audit.searchPlaceholder")}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
          <button type="submit" className="btn-secondary">
            {t("admin.audit.filterBtn")}
          </button>
        </form>
      </div>

      <div className="card overflow-hidden">
        {data.items.length === 0 ? (
          <p className="p-10 text-center text-sm text-slate-500">{t("admin.audit.empty")}</p>
        ) : (
          <div className="divide-y divide-slate-100 dark:divide-slate-800">
            {data.items.map((log) => (
              <div key={log.id} className="flex flex-col gap-1.5 px-5 py-3.5 sm:flex-row sm:items-center sm:justify-between">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="rounded-md bg-slate-100 px-2 py-0.5 font-mono text-[11px] font-semibold text-slate-700 dark:bg-slate-800 dark:text-slate-300">
                      {log.action}
                    </span>
                    <span className="text-sm font-medium text-slate-900 dark:text-white">{log.summary}</span>
                  </div>
                  <p className="mt-0.5 flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400">
                    <Shield size={11} /> {log.admin.name} ({log.admin.email})
                    {log.targetId ? ` · ${t("admin.audit.target", { type: log.targetType, id: log.targetId })}` : ""}
                  </p>
                </div>
                <span className="shrink-0 text-xs text-slate-400">{formatDateTime(log.createdAt, t.lang)}</span>
              </div>
            ))}
          </div>
        )}
      </div>

      <AdminPagination page={page} pages={data.pages} total={data.total} onChange={setPage} />
    </div>
  );
}
