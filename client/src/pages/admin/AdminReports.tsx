import { useCallback, useEffect, useState } from "react";
import { Ban, CheckCircle2, Flag, Home, MessageCircle, XCircle } from "lucide-react";
import toast from "react-hot-toast";
import { adminApi } from "../../adminApi";
import { useAdminLiveRefresh } from "../../adminSocket";
import { AdminReportItem, ReportStatus } from "../../types";
import { formatDateTime, useT } from "../../i18n";
import { PageLoader } from "../../components/ui";
import AdminPagination from "./AdminPagination";
import SanctionActionModal, { SanctionTarget } from "./SanctionActionModal";

interface ReportsResponse {
  items: AdminReportItem[];
  total: number;
  page: number;
  pages: number;
  counts: { open: number; reviewing: number; closed: number };
}

export default function AdminReports() {
  const t = useT();
  const [status, setStatus] = useState<string>("OPEN");
  const [targetType, setTargetType] = useState<string>("ALL");
  const [page, setPage] = useState(1);
  const [data, setData] = useState<ReportsResponse | null>(null);
  const [sanctionTarget, setSanctionTarget] = useState<SanctionTarget | null>(null);

  const load = useCallback(() => {
    const q = new URLSearchParams({ status, targetType, limit: "40", page: String(page) });
    adminApi<ReportsResponse>(`/reports?${q.toString()}`)
      .then((res) => {
        setData(res);
        // An action can empty the last page: step back to the new last page.
        if (page > res.pages) setPage(res.pages);
      })
      .catch((e) => toast.error((e as Error).message));
  }, [status, targetType, page]);

  useEffect(() => {
    load();
  }, [load]);

  useAdminLiveRefresh(["reports", "listings", "users"], load);

  const updateStatus = async (report: AdminReportItem, next: ReportStatus) => {
    const note = window.prompt(t("admin.reports.notePrompt"), report.resolutionNote || "");
    if (note === null) return;
    try {
      await adminApi(`/reports/${report.id}`, {
        method: "PATCH",
        body: { status: next, resolutionNote: note.trim() || undefined },
      });
      toast.success(t("admin.reports.toastUpdated", { id: report.id }));
      load();
      window.dispatchEvent(new Event("admin:refresh-counts"));
    } catch (e) {
      toast.error((e as Error).message);
    }
  };

  const rejectReportedListing = async (report: AdminReportItem) => {
    if (!report.listing) return;
    const reason = window.prompt(t("admin.reports.rejectListingPrompt"), report.reason);
    if (!reason || reason.trim().length < 3) return;
    try {
      await adminApi(`/listings/${report.listing.id}/reject`, {
        method: "PATCH",
        body: { reason: reason.trim() },
      });
      await adminApi(`/reports/${report.id}`, {
        method: "PATCH",
        body: { status: "RESOLVED", resolutionNote: t("admin.reports.rejectListingNote", { reason: reason.trim() }) },
      });
      toast.success(t("admin.reports.toastListingRejected"));
      load();
      window.dispatchEvent(new Event("admin:refresh-counts"));
    } catch (e) {
      toast.error((e as Error).message);
    }
  };

  if (!data) return <PageLoader />;

  const statusLabel = (s: ReportStatus) => t(`admin.reports.status.${s.toLowerCase()}`);

  return (
    <div className="mx-auto max-w-6xl space-y-5">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-white">{t("admin.reports.title")}</h1>
        <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">{t("admin.reports.subtitle")}</p>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-2">
          {[
            { id: "OPEN", label: t("admin.reports.status.open"), count: data.counts.open },
            { id: "REVIEWING", label: t("admin.reports.status.reviewing"), count: data.counts.reviewing },
            { id: "RESOLVED", label: t("admin.reports.status.resolved") },
            { id: "DISMISSED", label: t("admin.reports.status.dismissed") },
            { id: "ALL", label: t("admin.reports.status.all") },
          ].map((tb) => (
            <button
              key={tb.id}
              type="button"
              onClick={() => {
                setStatus(tb.id);
                setPage(1);
              }}
              className={`inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-sm font-semibold transition ${
                status === tb.id
                  ? "bg-brand-600 text-white"
                  : "border border-slate-200 bg-white text-slate-600 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300"
              }`}
            >
              {tb.label}
              {tb.count !== undefined && (
                <span className={`rounded-full px-1.5 py-0.5 text-xs ${status === tb.id ? "bg-white/20" : "bg-slate-100 dark:bg-slate-800"}`}>
                  {tb.count}
                </span>
              )}
            </button>
          ))}
        </div>

        <select
          className="input w-44"
          value={targetType}
          onChange={(e) => {
            setTargetType(e.target.value);
            setPage(1);
          }}
        >
          <option value="ALL">{t("admin.reports.type.all")}</option>
          <option value="LISTING">{t("admin.reports.type.listing")}</option>
          <option value="MESSAGE">{t("admin.reports.type.message")}</option>
        </select>
      </div>

      {data.items.length === 0 ? (
        <div className="card p-10 text-center text-sm text-slate-500 dark:text-slate-400">
          {t("admin.reports.empty")}
        </div>
      ) : (
        <div className="space-y-3">
          {data.items.map((r) => (
            <div key={r.id} className="card space-y-3 p-4">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-mono text-xs font-semibold text-slate-400">#{r.id}</span>
                  <span className="inline-flex items-center gap-1 rounded-full bg-red-50 px-2.5 py-0.5 text-xs font-semibold text-red-700 dark:bg-red-950/50 dark:text-red-300">
                    {r.targetType === "LISTING" ? <Home size={12} /> : <MessageCircle size={12} />}
                    {r.targetType === "LISTING" ? t("admin.reports.badge.listing") : t("admin.reports.badge.message")}
                  </span>
                  <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-semibold text-slate-700 dark:bg-slate-800 dark:text-slate-300">
                    {statusLabel(r.status)}
                  </span>
                  {r.targetUser.activeBan && (
                    <span className="rounded-full bg-red-600 px-2 py-0.5 text-[11px] font-bold text-white">
                      {t("admin.reports.targetBanned")}
                    </span>
                  )}
                </div>
                <span className="text-xs text-slate-400">{formatDateTime(r.createdAt, t.lang)}</span>
              </div>

              <div className="grid gap-3 md:grid-cols-2">
                <div className="rounded-xl bg-slate-50 p-3 text-xs dark:bg-slate-800/50">
                  <p className="font-semibold text-slate-700 dark:text-slate-200">
                    <Flag size={12} className="mr-1 inline text-red-500" />
                    {t("admin.reports.reason", { reason: r.reason })}
                  </p>
                  {r.details && <p className="mt-1 whitespace-pre-wrap text-slate-600 dark:text-slate-300">{r.details}</p>}
                  <p className="mt-2 text-[11px] text-slate-500">
                    {t("admin.reports.reporter")} <b>{r.reporter.name}</b> ({r.reporter.email})
                  </p>
                </div>

                <div className="rounded-xl border border-slate-200 p-3 text-xs dark:border-slate-800">
                  <p className="text-slate-500">
                    {t("admin.reports.reported")} <b className="text-slate-900 dark:text-white">{r.targetUser.name}</b> ({r.targetUser.email})
                  </p>
                  {r.listing && (
                    <p className="mt-1 font-medium text-brand-700 dark:text-brand-300">
                      {t("admin.reports.listingRef", { id: r.listing.id, title: r.listing.title, status: r.listing.status })}
                    </p>
                  )}
                  {r.messageSnapshot && (
                    <p className="mt-1.5 rounded-lg bg-red-50/70 p-2 italic text-red-950 dark:bg-red-950/30 dark:text-red-100">
                      “{r.messageSnapshot}”
                    </p>
                  )}
                </div>
              </div>

              {r.resolutionNote && (
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  <b>{t("admin.reports.resolutionNote")}</b> {r.resolutionNote}
                </p>
              )}

              <div className="flex flex-wrap items-center justify-end gap-2 border-t border-slate-100 pt-3 dark:border-slate-800">
                {r.targetUser.role !== "ADMIN" && (
                  <button
                    type="button"
                    onClick={() =>
                      setSanctionTarget({
                        userId: r.targetUser.id,
                        userName: r.targetUser.name,
                        userEmail: r.targetUser.email,
                        initialMode: "BAN",
                        sourceType: r.targetType === "LISTING" ? "LISTING" : "MESSAGE",
                        sourceId: r.targetType === "LISTING" ? r.listingId ?? r.id : r.messageId ?? r.id,
                      })
                    }
                    className="btn-danger btn-sm"
                  >
                    <Ban size={13} /> {t("admin.reports.warnBanUser")}
                  </button>
                )}

                {r.targetType === "LISTING" && r.listing && r.listing.status !== "REJECTED" && (
                  <button type="button" onClick={() => rejectReportedListing(r)} className="btn-secondary btn-sm">
                    {t("admin.reports.rejectListing")}
                  </button>
                )}

                {r.status !== "RESOLVED" && (
                  <button type="button" onClick={() => updateStatus(r, "RESOLVED")} className="btn-primary btn-sm">
                    <CheckCircle2 size={13} /> {t("admin.reports.markResolved")}
                  </button>
                )}

                {r.status !== "DISMISSED" && (
                  <button type="button" onClick={() => updateStatus(r, "DISMISSED")} className="btn-ghost btn-sm">
                    <XCircle size={13} /> {t("admin.reports.dismiss")}
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      <AdminPagination page={page} pages={data.pages} total={data.total} onChange={setPage} />

      <SanctionActionModal
        target={sanctionTarget}
        onClose={() => setSanctionTarget(null)}
        onDone={() => {
          load();
          window.dispatchEvent(new Event("admin:refresh-counts"));
        }}
      />
    </div>
  );
}
