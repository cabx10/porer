import { FormEvent, useCallback, useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { AlertTriangle, Ban, Check, Eye, ImageOff, Search, Trash2, X } from "lucide-react";
import toast from "react-hot-toast";
import { adminApi } from "../../adminApi";
import { useAdminLiveRefresh } from "../../adminSocket";
import { ActiveBanInfo, ListingModerationStatus } from "../../types";
import { formatDateTime, formatPrice, useT } from "../../i18n";
import { Field, Modal, PageLoader, Spinner } from "../../components/ui";
import SanctionActionModal, { SanctionTarget } from "./SanctionActionModal";
import AdminPagination from "./AdminPagination";

interface AdminListingItem {
  id: number;
  title: string;
  description: string;
  type: "HOME" | "OFFICE";
  price: number;
  area: number;
  rooms: number;
  city: string;
  district?: string | null;
  neighborhood?: string | null;
  address: string;
  photos: string[];
  status: ListingModerationStatus;
  rejectionReason?: string | null;
  reviewedAt?: string | null;
  createdAt: string;
  owner: {
    id: number;
    name: string;
    email: string;
    phone?: string | null;
    role: string;
    activeBan: ActiveBanInfo | null;
    warningCount: number;
  };
}

interface ListingsResponse {
  items: AdminListingItem[];
  total: number;
  page: number;
  pages: number;
  counts: { pending: number; approved: number; rejected: number };
}

export default function AdminListings() {
  const t = useT();
  const [params, setParams] = useSearchParams();
  const status = (params.get("status") || "PENDING").toUpperCase();
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [data, setData] = useState<ListingsResponse | null>(null);
  const [busyId, setBusyId] = useState<number | null>(null);

  const [preview, setPreview] = useState<AdminListingItem | null>(null);
  const [rejectTarget, setRejectTarget] = useState<AdminListingItem | null>(null);
  const [rejectReason, setRejectReason] = useState("");
  const [sanctionTarget, setSanctionTarget] = useState<SanctionTarget | null>(null);

  const load = useCallback(() => {
    const q = new URLSearchParams({ status, limit: "30", page: String(page) });
    if (search.trim()) q.set("search", search.trim());
    adminApi<ListingsResponse>(`/listings?${q.toString()}`)
      .then((res) => {
        setData(res);
        // An action can empty the last page: step back to the new last page.
        if (page > res.pages) setPage(res.pages);
      })
      .catch((e) => toast.error((e as Error).message));
  }, [status, search, page]);

  useEffect(() => {
    load();
  }, [status, page]);

  useAdminLiveRefresh(["listings", "users"], load);

  const notifySidebar = () => window.dispatchEvent(new Event("admin:refresh-counts"));

  const approve = async (item: AdminListingItem) => {
    setBusyId(item.id);
    try {
      await adminApi(`/listings/${item.id}/approve`, { method: "PATCH" });
      toast.success(t("admin.listings.toastApproved", { id: item.id }));
      setPreview(null);
      load();
      notifySidebar();
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusyId(null);
    }
  };

  const submitReject = async (e: FormEvent) => {
    e.preventDefault();
    if (!rejectTarget) return;
    if (rejectReason.trim().length < 3) {
      toast.error(t("admin.listings.toastRejectMin"));
      return;
    }
    setBusyId(rejectTarget.id);
    try {
      await adminApi(`/listings/${rejectTarget.id}/reject`, {
        method: "PATCH",
        body: { reason: rejectReason.trim() },
      });
      toast.success(t("admin.listings.toastRejected", { id: rejectTarget.id }));
      setRejectTarget(null);
      setRejectReason("");
      setPreview(null);
      load();
      notifySidebar();
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setBusyId(null);
    }
  };

  const removeListing = async (item: AdminListingItem) => {
    if (!window.confirm(t("admin.listings.confirmDelete", { id: item.id, title: item.title }))) return;
    setBusyId(item.id);
    try {
      await adminApi(`/listings/${item.id}`, { method: "DELETE" });
      toast.success(t("admin.listings.toastDeleted", { id: item.id }));
      setPreview(null);
      load();
      notifySidebar();
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusyId(null);
    }
  };

  if (!data) return <PageLoader />;

  const tabs = [
    { id: "PENDING", label: t("admin.listings.tab.pending"), count: data.counts.pending },
    { id: "APPROVED", label: t("admin.listings.tab.approved"), count: data.counts.approved },
    { id: "REJECTED", label: t("admin.listings.tab.rejected"), count: data.counts.rejected },
    { id: "ALL", label: t("admin.listings.tab.all"), count: data.counts.pending + data.counts.approved + data.counts.rejected },
  ];

  return (
    <div className="mx-auto max-w-6xl space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-white">{t("admin.listings.title")}</h1>
          <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">{t("admin.listings.subtitle")}</p>
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (page === 1) load();
            else setPage(1);
          }}
          className="flex gap-2"
        >
          <div className="relative">
            <Search size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
            <input
              className="input w-64 pl-9"
              placeholder={t("admin.listings.searchPlaceholder")}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
          <button type="submit" className="btn-secondary">
            {t("admin.listings.searchBtn")}
          </button>
        </form>
      </div>

      <div className="flex flex-wrap gap-2">
        {tabs.map((tb) => (
          <button
            key={tb.id}
            type="button"
            onClick={() => {
              setParams({ status: tb.id });
              setPage(1);
            }}
            className={`inline-flex items-center gap-2 rounded-xl px-3.5 py-2 text-sm font-semibold transition ${
              status === tb.id
                ? "bg-brand-600 text-white shadow-sm"
                : "border border-slate-200 bg-white text-slate-600 hover:bg-slate-50 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300"
            }`}
          >
            {tb.label}
            <span
              className={`rounded-full px-2 py-0.5 text-xs ${
                status === tb.id ? "bg-white/20 text-white" : "bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300"
              }`}
            >
              {tb.count}
            </span>
          </button>
        ))}
      </div>

      {data.items.length === 0 ? (
        <div className="card p-10 text-center text-sm text-slate-500 dark:text-slate-400">
          {t("admin.listings.empty")}
        </div>
      ) : (
        <div className="space-y-3">
          {data.items.map((item) => (
            <div key={item.id} className="card flex flex-col gap-4 p-4 lg:flex-row lg:items-center">
              <button
                type="button"
                onClick={() => setPreview(item)}
                className="h-28 w-full shrink-0 overflow-hidden rounded-xl bg-slate-100 dark:bg-slate-800 lg:w-40"
              >
                {item.photos[0] ? (
                  <img src={item.photos[0]} alt="" className="h-full w-full object-cover" />
                ) : (
                  <div className="grid h-full place-items-center text-slate-400">
                    <ImageOff size={22} />
                  </div>
                )}
              </button>

              <div className="min-w-0 flex-1 space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-mono text-xs font-semibold text-slate-400">#{item.id}</span>
                  <span
                    className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold ring-1 ring-inset ${
                      item.status === "APPROVED"
                        ? "bg-emerald-50 text-emerald-700 ring-emerald-200 dark:bg-emerald-500/10 dark:text-emerald-300 dark:ring-emerald-500/30"
                        : item.status === "PENDING"
                        ? "bg-amber-50 text-amber-700 ring-amber-200 dark:bg-amber-500/10 dark:text-amber-300 dark:ring-amber-500/30"
                        : "bg-red-50 text-red-700 ring-red-200 dark:bg-red-500/10 dark:text-red-300 dark:ring-red-500/30"
                    }`}
                  >
                    {item.status === "APPROVED"
                      ? t("admin.listings.status.approved")
                      : item.status === "PENDING"
                      ? t("admin.listings.status.pending")
                      : t("admin.listings.status.rejected")}
                  </span>
                  <span className="rounded-md bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                    {item.type === "HOME" ? t("admin.listings.type.home") : t("admin.listings.type.office")}
                  </span>
                  {item.owner.activeBan && (
                    <span className="rounded-full bg-red-600 px-2 py-0.5 text-[10px] font-bold text-white">
                      {t("admin.listings.ownerBanned")}
                    </span>
                  )}
                </div>

                <h3 className="line-clamp-1 text-base font-bold text-slate-900 dark:text-white">{item.title}</h3>
                <p className="text-sm text-slate-600 dark:text-slate-300">
                  <b>
                    {formatPrice(item.price, t.lang)}
                    {t("admin.listings.perMonth")}
                  </b>{" "}
                  · {item.area} m² · {t("admin.listings.rooms", { n: item.rooms })} ·{" "}
                  {[item.neighborhood, item.district, item.city].filter(Boolean).join(", ")}
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  {t("admin.listings.ownerLabel")} <b>{item.owner.name}</b> ({item.owner.email}) ·{" "}
                  {formatDateTime(item.createdAt, t.lang)}
                  {item.owner.warningCount > 0 && (
                    <span className="ml-2 font-semibold text-amber-600 dark:text-amber-400">
                      · {t("admin.listings.warningsCount", { n: item.owner.warningCount })}
                    </span>
                  )}
                </p>
                {item.rejectionReason && (
                  <p className="rounded-lg bg-red-50 px-2.5 py-1.5 text-xs text-red-700 dark:bg-red-950/30 dark:text-red-300">
                    <b>{t("admin.listings.rejectionReason")}</b> {item.rejectionReason}
                  </p>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2 lg:flex-col lg:items-stretch">
                <button type="button" onClick={() => setPreview(item)} className="btn-secondary btn-sm">
                  <Eye size={14} /> {t("admin.listings.inspect")}
                </button>
                {item.status !== "APPROVED" && (
                  <button
                    type="button"
                    disabled={busyId === item.id}
                    onClick={() => approve(item)}
                    className="btn-primary btn-sm"
                  >
                    {busyId === item.id ? <Spinner className="h-3.5 w-3.5" /> : <Check size={14} />} {t("admin.listings.approve")}
                  </button>
                )}
                {item.status !== "REJECTED" && (
                  <button
                    type="button"
                    disabled={busyId === item.id}
                    onClick={() => {
                      setRejectTarget(item);
                      setRejectReason("");
                    }}
                    className="btn-danger btn-sm"
                  >
                    <X size={14} /> {t("admin.listings.reject")}
                  </button>
                )}
                {item.owner.role !== "ADMIN" && (
                  <button
                    type="button"
                    onClick={() =>
                      setSanctionTarget({
                        userId: item.owner.id,
                        userName: item.owner.name,
                        userEmail: item.owner.email,
                        initialMode: "BAN",
                        sourceType: "LISTING",
                        sourceId: item.id,
                      })
                    }
                    className="btn-ghost btn-sm text-amber-700 hover:bg-amber-50 dark:text-amber-400 dark:hover:bg-amber-950/30"
                  >
                    <Ban size={14} /> {t("admin.listings.warnBan")}
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      <AdminPagination page={page} pages={data.pages} total={data.total} onChange={setPage} />

      {/* Preview Modal */}
      <Modal
        open={preview !== null}
        onClose={() => setPreview(null)}
        wide
        title={preview ? `#${preview.id} — ${preview.title}` : ""}
      >
        {preview && (
          <div className="space-y-4 p-5">
            {preview.photos.length > 0 && (
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                {preview.photos.map((p) => (
                  <a key={p} href={p} target="_blank" rel="noreferrer" className="aspect-[4/3] overflow-hidden rounded-xl bg-slate-100 dark:bg-slate-800">
                    <img src={p} alt="" className="h-full w-full object-cover" />
                  </a>
                ))}
              </div>
            )}

            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <div className="rounded-xl bg-slate-50 p-3 dark:bg-slate-800/50">
                <p className="text-[11px] text-slate-500">{t("admin.listings.field.price")}</p>
                <p className="font-bold text-slate-900 dark:text-white">
                  {formatPrice(preview.price, t.lang)}
                  {t("admin.listings.perMonth")}
                </p>
              </div>
              <div className="rounded-xl bg-slate-50 p-3 dark:bg-slate-800/50">
                <p className="text-[11px] text-slate-500">{t("admin.listings.field.area")}</p>
                <p className="font-bold text-slate-900 dark:text-white">{preview.area} m²</p>
              </div>
              <div className="rounded-xl bg-slate-50 p-3 dark:bg-slate-800/50">
                <p className="text-[11px] text-slate-500">{t("admin.listings.field.rooms")}</p>
                <p className="font-bold text-slate-900 dark:text-white">{preview.rooms}</p>
              </div>
              <div className="rounded-xl bg-slate-50 p-3 dark:bg-slate-800/50">
                <p className="text-[11px] text-slate-500">{t("admin.listings.field.location")}</p>
                <p className="truncate font-bold text-slate-900 dark:text-white">
                  {preview.district || preview.city}
                </p>
              </div>
            </div>

            <div className="rounded-xl border border-slate-200 p-4 dark:border-slate-800">
              <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">{t("admin.listings.field.description")}</p>
              <p className="mt-1.5 whitespace-pre-wrap text-sm text-slate-700 dark:text-slate-200">
                {preview.description || t("admin.listings.noDescription")}
              </p>
              {preview.address && (
                <p className="mt-2 text-xs text-slate-500">
                  <b>{t("admin.listings.address")}</b> {preview.address} ({preview.neighborhood}, {preview.district}, {preview.city})
                </p>
              )}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-4 dark:border-slate-800">
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => removeListing(preview)}
                  disabled={busyId === preview.id}
                  className="btn-ghost btn-sm text-red-600"
                >
                  <Trash2 size={14} /> {t("admin.listings.deletePermanent")}
                </button>
                {preview.owner.role !== "ADMIN" && (
                  <button
                    type="button"
                    onClick={() =>
                      setSanctionTarget({
                        userId: preview.owner.id,
                        userName: preview.owner.name,
                        userEmail: preview.owner.email,
                        initialMode: "WARNING",
                        sourceType: "LISTING",
                        sourceId: preview.id,
                      })
                    }
                    className="btn-secondary btn-sm"
                  >
                    <AlertTriangle size={14} /> {t("admin.listings.warnBanOwner")}
                  </button>
                )}
              </div>
              <div className="flex gap-2">
                {preview.status !== "REJECTED" && (
                  <button
                    type="button"
                    onClick={() => {
                      setRejectTarget(preview);
                      setRejectReason("");
                    }}
                    className="btn-danger"
                  >
                    <X size={15} /> {t("admin.listings.reject")}
                  </button>
                )}
                {preview.status !== "APPROVED" && (
                  <button
                    type="button"
                    disabled={busyId === preview.id}
                    onClick={() => approve(preview)}
                    className="btn-primary"
                  >
                    <Check size={15} /> {t("admin.listings.approvePublish")}
                  </button>
                )}
              </div>
            </div>
          </div>
        )}
      </Modal>

      {/* Reject Reason Modal */}
      <Modal
        open={rejectTarget !== null}
        onClose={() => setRejectTarget(null)}
        title={t("admin.listings.rejectModalTitle", { id: rejectTarget?.id ?? "" })}
      >
        <form onSubmit={submitReject} className="space-y-4 p-5">
          <Field label={t("admin.listings.rejectReasonLabel")}>
            <textarea
              className="input min-h-[100px] resize-y"
              placeholder={t("admin.listings.rejectReasonPlaceholder")}
              value={rejectReason}
              onChange={(e) => setRejectReason(e.target.value)}
              maxLength={1000}
              required
            />
          </Field>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setRejectTarget(null)} className="btn-secondary">
              {t("admin.listings.cancel")}
            </button>
            <button type="submit" disabled={busyId !== null} className="btn bg-red-600 text-white hover:bg-red-700">
              {busyId !== null && <Spinner className="h-4 w-4" />} {t("admin.listings.reject")}
            </button>
          </div>
        </form>
      </Modal>

      <SanctionActionModal
        target={sanctionTarget}
        onClose={() => setSanctionTarget(null)}
        onDone={() => {
          load();
          notifySidebar();
        }}
      />
    </div>
  );
}
