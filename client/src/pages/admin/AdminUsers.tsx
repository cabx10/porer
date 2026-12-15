import { useCallback, useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { AlertTriangle, Ban, CheckCircle2, Eye, MessageCircle, Search, Shield, Unlock } from "lucide-react";
import toast from "react-hot-toast";
import { adminApi } from "../../adminApi";
import { ActiveBanInfo, ListingModerationStatus } from "../../types";
import { formatDateTime, formatPrice } from "../../i18n";
import { Modal, PageLoader, Spinner } from "../../components/ui";
import AdminPagination from "./AdminPagination";
import SanctionActionModal, { SanctionTarget } from "./SanctionActionModal";

interface AdminUserRow {
  id: number;
  name: string;
  email: string;
  phone?: string | null;
  role: string;
  isConfigAdmin: boolean;
  createdAt: string;
  activeBan: ActiveBanInfo | null;
  listingCount: number;
  warningCount: number;
  openReportCount: number;
}

interface UsersResponse {
  items: AdminUserRow[];
  total: number;
  page: number;
  pages: number;
}

interface UserDetailResponse {
  id: number;
  name: string;
  email: string;
  phone?: string | null;
  role: string;
  isConfigAdmin: boolean;
  createdAt: string;
  activeBan: ActiveBanInfo | null;
  listings: {
    id: number;
    title: string;
    price: number;
    city: string;
    district?: string | null;
    status: ListingModerationStatus;
    createdAt: string;
  }[];
  recentSentMessages: {
    id: number;
    content: string;
    createdAt: string;
    receiver: { id: number; name: string; email: string };
    listing?: { id: number; title: string } | null;
  }[];
  sanctions: {
    id: number;
    type: "WARNING" | "BAN";
    durationDays?: number | null;
    isPermanent: boolean;
    reason: string;
    sourceType: string;
    sourceId?: number | null;
    expiresAt?: string | null;
    revokedAt?: string | null;
    revokeReason?: string | null;
    acknowledgedAt?: string | null;
    createdAt: string;
    createdBy: { id: number; name: string; email: string };
    revokedBy?: { id: number; name: string; email: string } | null;
  }[];
}

export default function AdminUsers() {
  const [params, setParams] = useSearchParams();
  const filter = (params.get("filter") || "ALL").toUpperCase();
  const [search, setSearch] = useState(params.get("search") || "");
  const [page, setPage] = useState(1);
  const [data, setData] = useState<UsersResponse | null>(null);

  const [detailId, setDetailId] = useState<number | null>(
    params.get("userId") ? Number(params.get("userId")) : null
  );
  const [detail, setDetail] = useState<UserDetailResponse | null>(null);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [unbanBusy, setUnbanBusy] = useState(false);
  const [sanctionTarget, setSanctionTarget] = useState<SanctionTarget | null>(null);

  const load = useCallback(() => {
    const q = new URLSearchParams({ filter, limit: "40", page: String(page) });
    if (search.trim()) q.set("search", search.trim());
    adminApi<UsersResponse>(`/users?${q.toString()}`)
      .then((res) => {
        setData(res);
        // An action can empty the last page: step back to the new last page.
        if (page > res.pages) setPage(res.pages);
      })
      .catch((e) => toast.error((e as Error).message));
  }, [filter, search, page]);

  useEffect(() => {
    load();
  }, [filter, page]);

  const loadDetail = useCallback((id: number) => {
    setLoadingDetail(true);
    adminApi<UserDetailResponse>(`/users/${id}`)
      .then(setDetail)
      .catch((e) => {
        toast.error((e as Error).message);
        setDetailId(null);
      })
      .finally(() => setLoadingDetail(false));
  }, []);

  useEffect(() => {
    if (detailId) loadDetail(detailId);
    else setDetail(null);
  }, [detailId, loadDetail]);

  const handleUnban = async (userId: number, userName: string) => {
    const note = window.prompt(`${userName} kullanıcısının banını kaldırma sebebi (isteğe bağlı):`, "İtiraz onaylandı / Admin kararı");
    if (note === null) return;
    setUnbanBusy(true);
    try {
      await adminApi(`/users/${userId}/unban`, {
        method: "POST",
        body: { reason: note.trim() || undefined },
      });
      toast.success(`${userName} kullanıcısının banı kaldırıldı.`);
      load();
      if (detailId === userId) loadDetail(userId);
      window.dispatchEvent(new Event("admin:refresh-counts"));
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setUnbanBusy(false);
    }
  };

  if (!data) return <PageLoader />;

  const filters = [
    { id: "ALL", label: "Tüm Kullanıcılar" },
    { id: "BANNED", label: "Aktif Banlılar" },
    { id: "WARNED", label: "Uyarı Alanlar" },
    { id: "ADMINS", label: "Adminler" },
  ];

  return (
    <div className="mx-auto max-w-6xl space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-white">Kullanıcılar & Ceza Yönetimi</h1>
          <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
            Kullanıcı sicillerini inceleyin; uyarı, süreli ban (1/3/5/7/30/90 gün) veya kalıcı ban uygulayın.
          </p>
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
              placeholder="Ad, e-posta, telefon veya #ID..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
          <button type="submit" className="btn-secondary">
            Ara
          </button>
        </form>
      </div>

      <div className="flex flex-wrap gap-2">
        {filters.map((f) => (
          <button
            key={f.id}
            type="button"
            onClick={() => {
              setParams({ filter: f.id });
              setPage(1);
            }}
            className={`rounded-xl px-3.5 py-2 text-sm font-semibold transition ${
              filter === f.id
                ? "bg-brand-600 text-white shadow-sm"
                : "border border-slate-200 bg-white text-slate-600 hover:bg-slate-50 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300"
            }`}
          >
            {f.label}
          </button>
        ))}
      </div>

      <div className="card overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-slate-200 bg-slate-50 text-xs uppercase text-slate-500 dark:border-slate-800 dark:bg-slate-800/50 dark:text-slate-400">
              <tr>
                <th className="px-4 py-3">Kullanıcı</th>
                <th className="px-4 py-3">Durum</th>
                <th className="px-4 py-3">İlan / Uyarı</th>
                <th className="px-4 py-3 text-right">İşlemler</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {data.items.length === 0 ? (
                <tr>
                  <td colSpan={4} className="px-4 py-10 text-center text-slate-500">
                    Kullanıcı bulunamadı.
                  </td>
                </tr>
              ) : (
                data.items.map((u) => (
                  <tr key={u.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/30">
                    <td className="px-4 py-3.5">
                      <div className="flex items-center gap-2">
                        <span className="font-semibold text-slate-900 dark:text-white">{u.name}</span>
                        {u.role === "ADMIN" && (
                          <span className="inline-flex items-center gap-1 rounded-full bg-brand-100 px-2 py-0.5 text-[10px] font-bold text-brand-800 dark:bg-brand-900/60 dark:text-brand-200">
                            <Shield size={10} /> ADMIN
                          </span>
                        )}
                      </div>
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        #{u.id} · {u.email} {u.phone ? `· ${u.phone}` : ""}
                      </p>
                    </td>
                    <td className="px-4 py-3.5">
                      {u.activeBan ? (
                        <div>
                          <span className="inline-flex items-center gap-1 rounded-full bg-red-100 px-2.5 py-0.5 text-xs font-bold text-red-700 dark:bg-red-950/70 dark:text-red-300">
                            <Ban size={12} /> {u.activeBan.isPermanent ? "Perma Ban" : "Süreli Ban"}
                          </span>
                          {!u.activeBan.isPermanent && u.activeBan.bannedUntil && (
                            <p className="mt-0.5 text-[11px] text-slate-500">
                              Bitiş: {formatDateTime(u.activeBan.bannedUntil, "tr")}
                            </p>
                          )}
                        </div>
                      ) : (
                        <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-0.5 text-xs font-semibold text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-300">
                          <CheckCircle2 size={12} /> Aktif
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-3.5 text-xs text-slate-600 dark:text-slate-300">
                      <p>{u.listingCount} ilan</p>
                      <p className={u.warningCount > 0 ? "font-semibold text-amber-600 dark:text-amber-400" : ""}>
                        {u.warningCount} uyarı {u.openReportCount > 0 ? `· ${u.openReportCount} açık şikayet` : ""}
                      </p>
                    </td>
                    <td className="px-4 py-3.5 text-right">
                      <div className="inline-flex flex-wrap justify-end gap-1.5">
                        <button type="button" onClick={() => setDetailId(u.id)} className="btn-secondary btn-sm">
                          <Eye size={13} /> Detay
                        </button>
                        {u.activeBan ? (
                          <button
                            type="button"
                            disabled={unbanBusy}
                            onClick={() => handleUnban(u.id, u.name)}
                            className="btn-primary btn-sm"
                          >
                            <Unlock size={13} /> Ban Kaldır
                          </button>
                        ) : (
                          u.role !== "ADMIN" && (
                            <button
                              type="button"
                              onClick={() =>
                                setSanctionTarget({
                                  userId: u.id,
                                  userName: u.name,
                                  userEmail: u.email,
                                  initialMode: "WARNING",
                                  sourceType: "MANUAL",
                                })
                              }
                              className="btn-danger btn-sm"
                            >
                              <Ban size={13} /> Uyarı / Ban
                            </button>
                          )
                        )}
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      <AdminPagination page={page} pages={data.pages} total={data.total} onChange={setPage} />

      {/* User Detail Inspector Modal */}
      <Modal
        open={detailId !== null}
        onClose={() => setDetailId(null)}
        wide
        title={detail ? `Kullanıcı Detayı: ${detail.name} (#${detail.id})` : "Kullanıcı Yükleniyor..."}
      >
        {loadingDetail || !detail ? (
          <div className="flex justify-center py-14 text-brand-600">
            <Spinner className="h-7 w-7" />
          </div>
        ) : (
          <div className="space-y-5 p-5">
            {/* Profile & Action Header */}
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50 p-4 dark:border-slate-800 dark:bg-slate-800/50">
              <div>
                <p className="font-bold text-slate-900 dark:text-white">{detail.name}</p>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  {detail.email} {detail.phone ? `· ${detail.phone}` : ""} · Kayıt: {formatDateTime(detail.createdAt, "tr")}
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                {detail.activeBan ? (
                  <button
                    type="button"
                    disabled={unbanBusy}
                    onClick={() => handleUnban(detail.id, detail.name)}
                    className="btn-primary btn-sm"
                  >
                    <Unlock size={14} /> Banı Kaldır
                  </button>
                ) : (
                  detail.role !== "ADMIN" && (
                    <>
                      <button
                        type="button"
                        onClick={() =>
                          setSanctionTarget({
                            userId: detail.id,
                            userName: detail.name,
                            userEmail: detail.email,
                            initialMode: "WARNING",
                            sourceType: "MANUAL",
                          })
                        }
                        className="btn-secondary btn-sm"
                      >
                        <AlertTriangle size={14} /> Uyarı Ver
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          setSanctionTarget({
                            userId: detail.id,
                            userName: detail.name,
                            userEmail: detail.email,
                            initialMode: "BAN",
                            sourceType: "MANUAL",
                          })
                        }
                        className="btn bg-red-600 px-3 py-1.5 text-xs text-white hover:bg-red-700"
                      >
                        <Ban size={14} /> Banla
                      </button>
                    </>
                  )
                )}
              </div>
            </div>

            {detail.activeBan && (
              <div className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-900 dark:border-red-900/50 dark:bg-red-950/30 dark:text-red-200">
                <p className="font-bold">
                  Aktif Ban: {detail.activeBan.isPermanent ? "Kalıcı (Perma)" : `Bitiş: ${formatDateTime(detail.activeBan.bannedUntil!, "tr")}`}
                </p>
                <p className="mt-1 text-xs">{detail.activeBan.reason}</p>
              </div>
            )}

            {/* Sanction History */}
            <div>
              <h3 className="mb-2 text-sm font-bold text-slate-900 dark:text-white">
                Ceza & Uyarı Sicili ({detail.sanctions.length})
              </h3>
              {detail.sanctions.length === 0 ? (
                <p className="rounded-xl border border-dashed border-slate-200 p-4 text-center text-xs text-slate-500 dark:border-slate-800">
                  Bu kullanıcının hiç uyarısı veya ban kaydı yok.
                </p>
              ) : (
                <div className="space-y-2">
                  {detail.sanctions.map((s) => (
                    <div key={s.id} className="rounded-xl border border-slate-200 p-3 text-xs dark:border-slate-800">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <span
                            className={`rounded-full px-2 py-0.5 font-bold ${
                              s.type === "BAN"
                                ? "bg-red-100 text-red-700 dark:bg-red-950/60 dark:text-red-300"
                                : "bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300"
                            }`}
                          >
                            {s.type === "BAN"
                              ? s.isPermanent
                                ? "PERMA BAN"
                                : `${s.durationDays} GÜN BAN`
                              : "UYARI"}
                          </span>
                          <span className="text-slate-500">Kaynak: {s.sourceType}</span>
                          {s.revokedAt && (
                            <span className="rounded-full bg-slate-100 px-2 py-0.5 font-semibold text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                              Kaldırıldı
                            </span>
                          )}
                        </div>
                        <span className="text-slate-400">{formatDateTime(s.createdAt, "tr")}</span>
                      </div>
                      <p className="mt-1.5 text-sm text-slate-800 dark:text-slate-200">{s.reason}</p>
                      <p className="mt-1 text-[11px] text-slate-400">
                        Uygulayan: {s.createdBy.name} ({s.createdBy.email})
                        {s.revokedBy && ` · Kaldıran: ${s.revokedBy.name} (${s.revokeReason || ""})`}
                      </p>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* User Listings */}
            <div>
              <h3 className="mb-2 text-sm font-bold text-slate-900 dark:text-white">
                İlanları ({detail.listings.length})
              </h3>
              {detail.listings.length === 0 ? (
                <p className="text-xs text-slate-500">İlan yok.</p>
              ) : (
                <div className="max-h-44 space-y-1.5 overflow-y-auto">
                  {detail.listings.map((l) => (
                    <div key={l.id} className="flex items-center justify-between gap-2 rounded-lg border border-slate-200 px-3 py-2 text-xs dark:border-slate-800">
                      <span className="truncate font-medium text-slate-800 dark:text-slate-200">
                        #{l.id} {l.title} ({formatPrice(l.price, "tr")})
                      </span>
                      <span className="shrink-0 rounded-full bg-slate-100 px-2 py-0.5 font-semibold dark:bg-slate-800">
                        {l.status}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Recent Sent Messages */}
            <div>
              <h3 className="mb-2 flex items-center gap-1.5 text-sm font-bold text-slate-900 dark:text-white">
                <MessageCircle size={15} /> Son Gönderdiği Mesajlar ({detail.recentSentMessages.length})
              </h3>
              {detail.recentSentMessages.length === 0 ? (
                <p className="text-xs text-slate-500">Gönderilmiş mesaj yok.</p>
              ) : (
                <div className="max-h-48 space-y-1.5 overflow-y-auto">
                  {detail.recentSentMessages.map((m) => (
                    <div key={m.id} className="rounded-lg border border-slate-200 px-3 py-2 text-xs dark:border-slate-800">
                      <div className="flex justify-between text-[11px] text-slate-400">
                        <span>Alıcı: {m.receiver.name}</span>
                        <span>{formatDateTime(m.createdAt, "tr")}</span>
                      </div>
                      <p className="mt-0.5 text-slate-700 dark:text-slate-200">{m.content}</p>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}
      </Modal>

      <SanctionActionModal
        target={sanctionTarget}
        onClose={() => setSanctionTarget(null)}
        onDone={() => {
          load();
          if (detailId) loadDetail(detailId);
          window.dispatchEvent(new Event("admin:refresh-counts"));
        }}
      />
    </div>
  );
}
