import { FormEvent, useCallback, useEffect, useState } from "react";
import { LifeBuoy, MessageSquarePlus, Send, ShieldCheck, Ticket } from "lucide-react";
import toast from "react-hot-toast";
import { api } from "../api";
import { formatDateTime, useT } from "../i18n";
import { SupportTicketSummary, TicketCategory, TicketStatus } from "../types";
import { EmptyState, Field, Modal, PageLoader, Spinner } from "../components/ui";

const STATUS_CLASSES: Record<TicketStatus, string> = {
  OPEN: "bg-amber-50 text-amber-700 ring-amber-200 dark:bg-amber-500/10 dark:text-amber-300 dark:ring-amber-500/30",
  IN_PROGRESS: "bg-sky-50 text-sky-700 ring-sky-200 dark:bg-sky-500/10 dark:text-sky-300 dark:ring-sky-500/30",
  ANSWERED: "bg-emerald-50 text-emerald-700 ring-emerald-200 dark:bg-emerald-500/10 dark:text-emerald-300 dark:ring-emerald-500/30",
  CLOSED: "bg-slate-100 text-slate-600 ring-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:ring-slate-700",
};

const KNOWN_STATUSES: TicketStatus[] = ["OPEN", "IN_PROGRESS", "ANSWERED", "CLOSED"];

export default function Support() {
  const t = useT();
  const statusOf = (s: TicketStatus) => (KNOWN_STATUSES.includes(s) ? s : "OPEN");
  const statusLabel = (s: TicketStatus) => t(`support.status.${statusOf(s)}`);
  const statusCls = (s: TicketStatus) => STATUS_CLASSES[statusOf(s)];
  const categoryLabel = (c: TicketCategory) => {
    const label = t(`support.cat.${c}`);
    return label === `support.cat.${c}` ? c : label;
  };
  const [tickets, setTickets] = useState<SupportTicketSummary[] | null>(null);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [detail, setDetail] = useState<SupportTicketSummary | null>(null);
  const [loadingDetail, setLoadingDetail] = useState(false);

  const [createOpen, setCreateOpen] = useState(false);
  const [subject, setSubject] = useState("");
  const [category, setCategory] = useState<TicketCategory>("LISTING");
  const [content, setContent] = useState("");
  const [creating, setCreating] = useState(false);

  const [reply, setReply] = useState("");
  const [replying, setReplying] = useState(false);

  const loadList = useCallback(() => {
    api<SupportTicketSummary[]>("/support/tickets")
      .then((list) => {
        setTickets(list);
        if (list.length > 0 && selectedId === null) {
          setSelectedId(list[0].id);
        }
      })
      .catch(() => setTickets([]));
  }, [selectedId]);

  useEffect(() => {
    loadList();
  }, []);

  const loadDetail = useCallback((id: number) => {
    setLoadingDetail(true);
    api<SupportTicketSummary>(`/support/tickets/${id}`)
      .then(setDetail)
      .catch(() => setDetail(null))
      .finally(() => setLoadingDetail(false));
  }, []);

  useEffect(() => {
    if (selectedId !== null) loadDetail(selectedId);
    else setDetail(null);
  }, [selectedId, loadDetail]);

  const handleCreate = async (e: FormEvent) => {
    e.preventDefault();
    if (subject.trim().length < 3) {
      toast.error(t("support.subjectMin"));
      return;
    }
    if (content.trim().length < 10) {
      toast.error(t("support.messageMin"));
      return;
    }
    setCreating(true);
    try {
      const created = await api<SupportTicketSummary>("/support/tickets", {
        method: "POST",
        body: { subject: subject.trim(), category, content: content.trim() },
      });
      toast.success(t("support.created"));
      setCreateOpen(false);
      setSubject("");
      setContent("");
      setCategory("LISTING");
      loadList();
      setSelectedId(created.id);
      setDetail(created);
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setCreating(false);
    }
  };

  const handleReply = async (e: FormEvent) => {
    e.preventDefault();
    if (!detail || !reply.trim() || replying) return;
    setReplying(true);
    try {
      const msg = await api(`/support/tickets/${detail.id}/messages`, {
        method: "POST",
        body: { content: reply.trim() },
      });
      setDetail((prev) =>
        prev
          ? {
              ...prev,
              status: "OPEN",
              messages: [...(prev.messages ?? []), msg as any],
            }
          : prev
      );
      setReply("");
      loadList();
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setReplying(false);
    }
  };

  if (tickets === null) return <PageLoader />;

  return (
    <div className="page py-8">
      <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
            <LifeBuoy className="text-brand-600" size={24} /> {t("support.title")}
          </h1>
          <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
            {t("support.subtitle")}
          </p>
        </div>
        <button onClick={() => setCreateOpen(true)} className="btn-primary">
          <MessageSquarePlus size={17} /> {t("support.new")}
        </button>
      </div>

      {tickets.length === 0 ? (
        <EmptyState
          icon={<Ticket size={22} />}
          title={t("support.emptyTitle")}
          text={t("support.emptyText")}
          action={
            <button onClick={() => setCreateOpen(true)} className="btn-primary">
              <MessageSquarePlus size={16} /> {t("support.createFirst")}
            </button>
          }
        />
      ) : (
        <div className="card grid min-h-[520px] overflow-hidden md:grid-cols-[320px_minmax(0,1fr)]">
          <aside className="max-h-[680px] overflow-y-auto border-b border-slate-200 dark:border-slate-800 md:border-b-0 md:border-r">
            {tickets.map((tk) => {
              const active = tk.id === selectedId;
              return (
                <button
                  key={tk.id}
                  type="button"
                  onClick={() => setSelectedId(tk.id)}
                  className={`block w-full border-b border-slate-100 p-4 text-left transition dark:border-slate-800 ${
                    active ? "bg-brand-50 dark:bg-brand-900/30" : "hover:bg-slate-50 dark:hover:bg-slate-800/50"
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-slate-400">#{tk.id}</span>
                    <span className={`inline-flex rounded-full px-2 py-0.5 text-[11px] font-semibold ring-1 ring-inset ${statusCls(tk.status)}`}>
                      {statusLabel(tk.status)}
                    </span>
                  </div>
                  <p className="mt-1 line-clamp-1 font-semibold text-slate-900 dark:text-white">{tk.subject}</p>
                  <p className="mt-0.5 text-xs text-brand-700 dark:text-brand-300">
                    {categoryLabel(tk.category)}
                  </p>
                  {tk.lastMessage && (
                    <p className="mt-1.5 line-clamp-1 text-xs text-slate-500 dark:text-slate-400">
                      {tk.lastMessage.isAdminReply ? t("support.lastAdmin") : t("support.lastYou")}
                      {tk.lastMessage.content}
                    </p>
                  )}
                </button>
              );
            })}
          </aside>

          <section className="flex min-h-[420px] flex-col">
            {loadingDetail ? (
              <div className="grid flex-1 place-items-center text-brand-600">
                <Spinner />
              </div>
            ) : detail ? (
              <>
                <header className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-4 dark:border-slate-800">
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="text-xs font-semibold text-slate-400">#{detail.id}</span>
                      <span className="rounded-md bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                        {categoryLabel(detail.category)}
                      </span>
                    </div>
                    <h2 className="mt-1 text-base font-bold text-slate-900 dark:text-white">{detail.subject}</h2>
                  </div>
                  <span
                    className={`inline-flex rounded-full px-2.5 py-1 text-xs font-semibold ring-1 ring-inset ${
                      statusCls(detail.status)
                    }`}
                  >
                    {statusLabel(detail.status)}
                  </span>
                </header>

                <div className="flex-1 space-y-3 overflow-y-auto bg-slate-50/70 p-5 dark:bg-slate-950/30">
                  {detail.messages?.map((m) => (
                    <div key={m.id} className={`flex ${m.isAdminReply ? "justify-start" : "justify-end"}`}>
                      <div
                        className={`max-w-[82%] rounded-2xl px-4 py-3 text-sm shadow-sm ${
                          m.isAdminReply
                            ? "rounded-bl-md border border-brand-200 bg-white text-slate-800 dark:border-brand-800/70 dark:bg-slate-900 dark:text-slate-100"
                            : "rounded-br-md bg-brand-700 text-white"
                        }`}
                      >
                        <div
                          className={`mb-1 flex items-center gap-1.5 text-[11px] font-semibold ${
                            m.isAdminReply ? "text-brand-700 dark:text-brand-300" : "text-brand-100"
                          }`}
                        >
                          {m.isAdminReply && <ShieldCheck size={13} />}
                          <span>{m.isAdminReply ? t("support.team") : t("support.you")}</span>
                          <span className="opacity-70">· {formatDateTime(m.createdAt, t.lang)}</span>
                        </div>
                        <p className="whitespace-pre-wrap break-words leading-relaxed">{m.content}</p>
                      </div>
                    </div>
                  ))}
                </div>

                {detail.status === "CLOSED" ? (
                  <div className="border-t border-slate-200 bg-slate-50 px-5 py-3.5 text-center text-xs font-medium text-slate-500 dark:border-slate-800 dark:bg-slate-900/50 dark:text-slate-400">
                    {t("support.closedNotice")}
                  </div>
                ) : (
                  <form onSubmit={handleReply} className="flex gap-2 border-t border-slate-200 bg-white p-3.5 dark:border-slate-800 dark:bg-slate-900">
                    <input
                      className="input"
                      placeholder={t("support.replyPlaceholder")}
                      value={reply}
                      onChange={(e) => setReply(e.target.value)}
                      maxLength={3000}
                    />
                    <button type="submit" disabled={!reply.trim() || replying} className="btn-primary px-4">
                      {replying ? <Spinner className="h-4 w-4" /> : <Send size={16} />}
                      {t("support.send")}
                    </button>
                  </form>
                )}
              </>
            ) : (
              <div className="grid flex-1 place-items-center p-8 text-sm text-slate-500">
                {t("support.selectHint")}
              </div>
            )}
          </section>
        </div>
      )}

      <Modal open={createOpen} onClose={() => setCreateOpen(false)} title={t("support.modalTitle")}>
        <form onSubmit={handleCreate} className="space-y-4 p-5">
          <Field label={t("support.category")}>
            <select
              className="input"
              value={category}
              onChange={(e) => setCategory(e.target.value as TicketCategory)}
            >
              <option value="LISTING">{t("support.opt.LISTING")}</option>
              <option value="ACCOUNT">{t("support.opt.ACCOUNT")}</option>
              <option value="REPORT">{t("support.opt.REPORT")}</option>
              <option value="TECHNICAL">{t("support.opt.TECHNICAL")}</option>
              <option value="OTHER">{t("support.opt.OTHER")}</option>
            </select>
          </Field>

          <Field label={t("support.subject")}>
            <input
              className="input"
              placeholder={t("support.subjectPlaceholder")}
              value={subject}
              onChange={(e) => setSubject(e.target.value)}
              maxLength={140}
              required
            />
          </Field>

          <Field label={t("support.message")}>
            <textarea
              className="input min-h-[120px] resize-y"
              placeholder={t("support.messagePlaceholder")}
              value={content}
              onChange={(e) => setContent(e.target.value)}
              maxLength={3000}
              required
            />
          </Field>

          <div className="flex justify-end gap-2 pt-1">
            <button type="button" onClick={() => setCreateOpen(false)} className="btn-secondary">
              {t("support.cancel")}
            </button>
            <button type="submit" disabled={creating} className="btn-primary">
              {creating ? <Spinner className="h-4 w-4" /> : <Send size={15} />}
              {t("support.submit")}
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
