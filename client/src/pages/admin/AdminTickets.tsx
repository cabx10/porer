import { FormEvent, useCallback, useEffect, useState } from "react";
import { Ban, LifeBuoy, Send, ShieldCheck, Unlock } from "lucide-react";
import toast from "react-hot-toast";
import { adminApi } from "../../adminApi";
import { useAdminLiveRefresh } from "../../adminSocket";
import { SupportTicketSummary, TicketCategory, TicketStatus } from "../../types";
import { formatDateTime, useT } from "../../i18n";
import { PageLoader, Spinner } from "../../components/ui";
import AdminPagination from "./AdminPagination";

const STATUS_STYLE: Record<TicketStatus, string> = {
  OPEN: "bg-amber-50 text-amber-700 ring-amber-200 dark:bg-amber-500/10 dark:text-amber-300 dark:ring-amber-500/30",
  IN_PROGRESS: "bg-sky-50 text-sky-700 ring-sky-200 dark:bg-sky-500/10 dark:text-sky-300 dark:ring-sky-500/30",
  ANSWERED: "bg-emerald-50 text-emerald-700 ring-emerald-200 dark:bg-emerald-500/10 dark:text-emerald-300 dark:ring-emerald-500/30",
  CLOSED: "bg-slate-100 text-slate-600 ring-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:ring-slate-700",
};

interface TicketsResponse {
  items: SupportTicketSummary[];
  total: number;
  page: number;
  pages: number;
  counts: { open: number; answered: number; closed: number; banAppeals: number };
}

export default function AdminTickets() {
  const t = useT();
  const [statusFilter, setStatusFilter] = useState("ACTIVE");
  const [categoryFilter, setCategoryFilter] = useState("ALL");
  const [page, setPage] = useState(1);
  const [data, setData] = useState<TicketsResponse | null>(null);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [detail, setDetail] = useState<SupportTicketSummary | null>(null);
  const [loadingDetail, setLoadingDetail] = useState(false);

  const [replyText, setReplyText] = useState("");
  const [replyBusy, setReplyBusy] = useState(false);
  const [unbanBusy, setUnbanBusy] = useState(false);

  const loadList = useCallback(() => {
    const q = new URLSearchParams({ status: statusFilter, category: categoryFilter, limit: "40", page: String(page) });
    adminApi<TicketsResponse>(`/tickets?${q.toString()}`)
      .then((res) => {
        setData(res);
        // An action can empty the last page: step back to the new last page.
        if (page > res.pages) setPage(res.pages);
        if (res.items.length > 0 && !res.items.some((x) => x.id === selectedId)) {
          setSelectedId(res.items[0].id);
        } else if (res.items.length === 0) {
          setSelectedId(null);
          setDetail(null);
        }
      })
      .catch((e) => toast.error((e as Error).message));
  }, [statusFilter, categoryFilter, selectedId, page]);

  useEffect(() => {
    loadList();
  }, [statusFilter, categoryFilter, page]);

  const loadDetail = useCallback((id: number, silent = false) => {
    if (!silent) setLoadingDetail(true);
    adminApi<SupportTicketSummary>(`/tickets/${id}`)
      .then(setDetail)
      .catch(() => {
        if (!silent) setDetail(null);
      })
      .finally(() => {
        if (!silent) setLoadingDetail(false);
      });
  }, []);

  useEffect(() => {
    if (selectedId) loadDetail(selectedId);
    else setDetail(null);
  }, [selectedId, loadDetail]);

  useAdminLiveRefresh(["tickets", "users"], () => {
    loadList();
    if (selectedId) loadDetail(selectedId, true);
  });

  const sendReply = async (e: FormEvent) => {
    e.preventDefault();
    if (!detail || !replyText.trim() || replyBusy) return;
    setReplyBusy(true);
    try {
      const res = await adminApi<{ message: any; status: TicketStatus }>(`/tickets/${detail.id}/reply`, {
        method: "POST",
        body: { content: replyText.trim(), status: "ANSWERED" },
      });
      setDetail((prev) =>
        prev
          ? { ...prev, status: res.status, messages: [...(prev.messages ?? []), res.message] }
          : prev
      );
      setReplyText("");
      toast.success(t("admin.tickets.toastReplied"));
      loadList();
      window.dispatchEvent(new Event("admin:refresh-counts"));
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setReplyBusy(false);
    }
  };

  const changeStatus = async (next: TicketStatus) => {
    if (!detail) return;
    try {
      await adminApi(`/tickets/${detail.id}/status`, {
        method: "PATCH",
        body: { status: next },
      });
      setDetail((prev) => (prev ? { ...prev, status: next } : prev));
      toast.success(t("admin.tickets.toastStatusUpdated"));
      loadList();
      window.dispatchEvent(new Event("admin:refresh-counts"));
    } catch (e) {
      toast.error((e as Error).message);
    }
  };

  const unbanTicketOwner = async () => {
    if (!detail?.user) return;
    const note = window.prompt(t("admin.tickets.unbanPrompt", { name: detail.user.name }), t("admin.tickets.unbanDefault"));
    if (note === null) return;
    setUnbanBusy(true);
    try {
      await adminApi(`/users/${detail.user.id}/unban`, {
        method: "POST",
        body: { reason: note.trim() || undefined },
      });
      toast.success(t("admin.users.toastUnbanned", { name: detail.user.name }));
      loadDetail(detail.id);
      loadList();
      window.dispatchEvent(new Event("admin:refresh-counts"));
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setUnbanBusy(false);
    }
  };

  if (!data) return <PageLoader />;

  const categoryLabel = (cat: TicketCategory) => t(`admin.tickets.cat.${cat}`);
  const statusLabel = (st: TicketStatus) => t(`admin.tickets.status.${st}`);

  return (
    <div className="mx-auto max-w-6xl space-y-5">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-white">{t("admin.tickets.title")}</h1>
        <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">{t("admin.tickets.subtitle")}</p>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-2">
          {[
            { id: "ACTIVE", label: t("admin.tickets.tab.active"), count: data.counts.open },
            { id: "ANSWERED", label: t("admin.tickets.tab.answered"), count: data.counts.answered },
            { id: "CLOSED", label: t("admin.tickets.tab.closed"), count: data.counts.closed },
            { id: "ALL", label: t("admin.tickets.tab.all") },
          ].map((tb) => (
            <button
              key={tb.id}
              type="button"
              onClick={() => {
                setStatusFilter(tb.id);
                setPage(1);
              }}
              className={`inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-sm font-semibold transition ${
                statusFilter === tb.id
                  ? "bg-brand-600 text-white"
                  : "border border-slate-200 bg-white text-slate-600 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300"
              }`}
            >
              {tb.label}
              {tb.count !== undefined && (
                <span className={`rounded-full px-1.5 py-0.5 text-xs ${statusFilter === tb.id ? "bg-white/20" : "bg-slate-100 dark:bg-slate-800"}`}>
                  {tb.count}
                </span>
              )}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2">
          {data.counts.banAppeals > 0 && (
            <button
              type="button"
              onClick={() => {
                setCategoryFilter("BAN_APPEAL");
                setStatusFilter("ACTIVE");
                setPage(1);
              }}
              className="inline-flex items-center gap-1.5 rounded-xl bg-red-50 px-3 py-2 text-xs font-bold text-red-700 ring-1 ring-red-200 hover:bg-red-100 dark:bg-red-950/50 dark:text-red-300 dark:ring-red-900"
            >
              <Ban size={13} /> {t("admin.tickets.activeAppeals", { n: data.counts.banAppeals })}
            </button>
          )}
          <select
            className="input w-44"
            value={categoryFilter}
            onChange={(e) => {
              setCategoryFilter(e.target.value);
              setPage(1);
            }}
          >
            <option value="ALL">{t("admin.tickets.cat.all")}</option>
            <option value="BAN_APPEAL">{t("admin.tickets.cat.BAN_APPEAL_PLURAL")}</option>
            <option value="LISTING">{t("admin.tickets.cat.LISTING_OPT")}</option>
            <option value="ACCOUNT">{t("admin.tickets.cat.ACCOUNT")}</option>
            <option value="REPORT">{t("admin.tickets.cat.REPORT")}</option>
            <option value="TECHNICAL">{t("admin.tickets.cat.TECHNICAL")}</option>
            <option value="OTHER">{t("admin.tickets.cat.OTHER")}</option>
          </select>
        </div>
      </div>

      <div className="card grid min-h-[540px] overflow-hidden md:grid-cols-[320px_minmax(0,1fr)]">
        <aside className="max-h-[680px] overflow-y-auto border-b border-slate-200 dark:border-slate-800 md:border-b-0 md:border-r">
          {data.items.length === 0 ? (
            <div className="p-8 text-center text-sm text-slate-500">{t("admin.tickets.empty")}</div>
          ) : (
            data.items.map((tk) => {
              const cls = STATUS_STYLE[tk.status] ?? STATUS_STYLE.OPEN;
              const active = tk.id === selectedId;
              return (
                <button
                  key={tk.id}
                  type="button"
                  onClick={() => setSelectedId(tk.id)}
                  className={`block w-full border-b border-slate-100 p-4 text-left transition dark:border-slate-800 ${
                    active ? "bg-brand-50 dark:bg-brand-900/30" : "hover:bg-slate-50 dark:hover:bg-slate-800/40"
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5">
                      <span className="font-mono text-xs text-slate-400">#{tk.id}</span>
                      {tk.category === "BAN_APPEAL" && (
                        <span className="rounded bg-red-600 px-1.5 py-0.5 text-[10px] font-bold text-white">
                          {t("admin.tickets.banAppealBadge")}
                        </span>
                      )}
                    </div>
                    <span className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ring-1 ring-inset ${cls}`}>
                      {statusLabel(tk.status)}
                    </span>
                  </div>
                  <p className="mt-1 line-clamp-1 font-semibold text-slate-900 dark:text-white">{tk.subject}</p>
                  <p className="mt-0.5 truncate text-xs text-slate-500 dark:text-slate-400">
                    {tk.user?.name} ({tk.user?.email})
                  </p>
                  {tk.lastMessage && (
                    <p className="mt-1 line-clamp-1 text-xs text-slate-500 dark:text-slate-400">
                      {tk.lastMessage.isAdminReply ? t("admin.tickets.adminPrefix") : ""}
                      {tk.lastMessage.content}
                    </p>
                  )}
                </button>
              );
            })
          )}
        </aside>

        <section className="flex min-h-[460px] flex-col">
          {loadingDetail ? (
            <div className="grid flex-1 place-items-center text-brand-600">
              <Spinner />
            </div>
          ) : detail ? (
            <>
              <header className="space-y-3 border-b border-slate-200 px-5 py-4 dark:border-slate-800">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-xs text-slate-400">#{detail.id}</span>
                      <span className="rounded-md bg-slate-100 px-2 py-0.5 text-xs font-semibold text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                        {categoryLabel(detail.category)}
                      </span>
                    </div>
                    <h2 className="mt-1 text-base font-bold text-slate-900 dark:text-white">{detail.subject}</h2>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      {detail.user?.name} · {detail.user?.email}
                    </p>
                  </div>

                  <div className="flex items-center gap-2">
                    <select
                      className="input w-36 py-1.5 text-xs"
                      value={detail.status}
                      onChange={(e) => changeStatus(e.target.value as TicketStatus)}
                    >
                      <option value="OPEN">{t("admin.tickets.status.OPEN")}</option>
                      <option value="IN_PROGRESS">{t("admin.tickets.status.IN_PROGRESS")}</option>
                      <option value="ANSWERED">{t("admin.tickets.status.ANSWERED")}</option>
                      <option value="CLOSED">{t("admin.tickets.status.CLOSED")}</option>
                    </select>
                  </div>
                </div>

                {detail.user?.activeBan && (
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-900 dark:border-red-900/50 dark:bg-red-950/30 dark:text-red-200">
                    <div>
                      <p className="font-bold">
                        {t("admin.tickets.userBannedBanner", {
                          detail: detail.user.activeBan.isPermanent
                            ? t("admin.users.permanent")
                            : t("admin.users.banUntil", { date: formatDateTime(detail.user.activeBan.bannedUntil!, t.lang) }),
                        })}
                      </p>
                      <p className="mt-0.5 opacity-90">{t("admin.tickets.reasonLabel", { reason: detail.user.activeBan.reason })}</p>
                    </div>
                    <button
                      type="button"
                      disabled={unbanBusy}
                      onClick={unbanTicketOwner}
                      className="btn-primary btn-sm"
                    >
                      <Unlock size={13} /> {t("admin.users.unbanAction")}
                    </button>
                  </div>
                )}
              </header>

              <div className="flex-1 space-y-3 overflow-y-auto bg-slate-50/70 p-5 dark:bg-slate-950/30">
                {detail.messages?.map((m) => (
                  <div key={m.id} className={`flex ${m.isAdminReply ? "justify-end" : "justify-start"}`}>
                    <div
                      className={`max-w-[82%] rounded-2xl px-4 py-3 text-sm shadow-sm ${
                        m.isAdminReply
                          ? "rounded-br-md bg-brand-700 text-white"
                          : "rounded-bl-md border border-slate-200 bg-white text-slate-800 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                      }`}
                    >
                      <div
                        className={`mb-1 flex items-center gap-1.5 text-[11px] font-semibold ${
                          m.isAdminReply ? "text-brand-100" : "text-slate-500 dark:text-slate-400"
                        }`}
                      >
                        {m.isAdminReply && <ShieldCheck size={12} />}
                        <span>{m.isAdminReply ? `${m.sender?.name || "Admin"} (Admin)` : detail.user?.name}</span>
                        <span className="opacity-75">· {formatDateTime(m.createdAt, t.lang)}</span>
                      </div>
                      <p className="whitespace-pre-wrap break-words leading-relaxed">{m.content}</p>
                    </div>
                  </div>
                ))}
              </div>

              <form onSubmit={sendReply} className="flex gap-2 border-t border-slate-200 bg-white p-3.5 dark:border-slate-800 dark:bg-slate-900">
                <input
                  className="input"
                  placeholder={t("admin.tickets.replyPlaceholder")}
                  value={replyText}
                  onChange={(e) => setReplyText(e.target.value)}
                  maxLength={3000}
                />
                <button type="submit" disabled={!replyText.trim() || replyBusy} className="btn-primary px-4">
                  {replyBusy ? <Spinner className="h-4 w-4" /> : <Send size={15} />}
                  {t("admin.tickets.replyBtn")}
                </button>
              </form>
            </>
          ) : (
            <div className="grid flex-1 place-items-center p-8 text-center text-sm text-slate-500">
              <div>
                <LifeBuoy size={32} className="mx-auto mb-2 opacity-40" />
                {t("admin.tickets.selectPrompt")}
              </div>
            </div>
          )}
        </section>
      </div>

      <AdminPagination page={page} pages={data.pages} total={data.total} onChange={setPage} />
    </div>
  );
}
