import { useCallback, useEffect, useState } from "react";
import { ClipboardList, Search, Shield } from "lucide-react";
import toast from "react-hot-toast";
import { adminApi } from "../../adminApi";
import { AdminAuditLogItem } from "../../types";
import { formatDateTime } from "../../i18n";
import { PageLoader } from "../../components/ui";
import AdminPagination from "./AdminPagination";

const ACTION_OPTIONS = [
  { value: "ALL", label: "Tüm İşlemler" },
  { value: "LISTING_APPROVED", label: "İlan Onayı" },
  { value: "LISTING_REJECTED", label: "İlan Reddi" },
  { value: "LISTING_DELETED", label: "İlan Silme" },
  { value: "USER_WARNED", label: "Kullanıcı Uyarı" },
  { value: "USER_BANNED", label: "Kullanıcı Ban" },
  { value: "USER_UNBANNED", label: "Ban Kaldırma" },
  { value: "TICKET_REPLIED", label: "Ticket Yanıtı" },
  { value: "TICKET_STATUS_CHANGED", label: "Ticket Durumu" },
  { value: "REPORT_UPDATED", label: "Şikayet Güncelleme" },
  { value: "ADMIN_GRANTED", label: "Admin Yetkisi Verme" },
  { value: "ADMIN_REVOKED", label: "Admin Yetkisi Kaldırma" },
];

interface AuditResponse {
  items: AdminAuditLogItem[];
  total: number;
  page: number;
  pages: number;
}

export default function AdminAuditLogs() {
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

  if (!data) return <PageLoader />;

  return (
    <div className="mx-auto max-w-6xl space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
            <ClipboardList size={22} className="text-brand-600" /> Admin İşlem Kayıtları (Audit Log)
          </h1>
          <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
            Tüm ilan onayları, ban/uyarı kararları, destek yanıtları ve yetki değişikliklerinin kronolojik kaydı.
          </p>
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (page === 1) load();
            else setPage(1);
          }}
          className="flex flex-wrap gap-2"
        >
          <select className="input w-48" value={action} onChange={(e) => {
              setAction(e.target.value);
              setPage(1);
            }}>
            {ACTION_OPTIONS.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
          <div className="relative">
            <Search size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
            <input
              className="input w-56 pl-9"
              placeholder="Özet veya admin ara..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
          <button type="submit" className="btn-secondary">
            Filtrele
          </button>
        </form>
      </div>

      <div className="card overflow-hidden">
        {data.items.length === 0 ? (
          <p className="p-10 text-center text-sm text-slate-500">Kayıt bulunamadı.</p>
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
                    {log.targetId ? ` · Hedef: ${log.targetType} #${log.targetId}` : ""}
                  </p>
                </div>
                <span className="shrink-0 text-xs text-slate-400">{formatDateTime(log.createdAt, "tr")}</span>
              </div>
            ))}
          </div>
        )}
      </div>

      <AdminPagination page={page} pages={data.pages} total={data.total} onChange={setPage} />
    </div>
  );
}
