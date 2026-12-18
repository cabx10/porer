import { FormEvent, useEffect, useState } from "react";
import { AlertTriangle, Ban, CheckCircle2, Clock, LifeBuoy, Send, ShieldAlert, X } from "lucide-react";
import toast from "react-hot-toast";
import { api } from "../api";
import { BanModalPayload, SupportTicketSummary, UserWarning } from "../types";
import { formatDateTime, TFunction, useT } from "../i18n";
import { Spinner } from "./ui";

function formatRemaining(bannedUntil: string | null, t: TFunction): string | null {
  if (!bannedUntil) return null;
  const diff = new Date(bannedUntil).getTime() - Date.now();
  if (diff <= 0) return t("sanction.timeExpired");
  const totalMinutes = Math.ceil(diff / 60000);
  const days = Math.floor(totalMinutes / (60 * 24));
  const hours = Math.floor((totalMinutes % (60 * 24)) / 60);
  const mins = totalMinutes % 60;
  const parts: string[] = [];
  if (days > 0) parts.push(t("sanction.daysShort", { n: days }));
  if (hours > 0) parts.push(t("sanction.hoursShort", { n: hours }));
  if (days === 0 && mins > 0) parts.push(t("sanction.minsShort", { n: mins }));
  return parts.join(" ") || t("sanction.lessThanMin");
}

export function BanModal({
  payload,
  onClose,
}: {
  payload: BanModalPayload | null;
  onClose: () => void;
}) {
  const t = useT();
  const [appealOpen, setAppealOpen] = useState(false);
  const [tickets, setTickets] = useState<SupportTicketSummary[]>([]);
  const [loadingTickets, setLoadingTickets] = useState(false);
  const [appealText, setAppealText] = useState("");
  const [sending, setSending] = useState(false);

  const appealToken = payload?.appealToken;
  const ban = payload?.ban;

  useEffect(() => {
    setAppealOpen(false);
    setTickets([]);
    setAppealText("");
  }, [payload]);

  useEffect(() => {
    if (!appealOpen || !appealToken) return;
    setLoadingTickets(true);
    fetch("/api/support/ban-appeal", {
      headers: { "X-Appeal-Token": appealToken },
    })
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (data?.tickets) setTickets(data.tickets);
      })
      .catch(() => {})
      .finally(() => setLoadingTickets(false));
  }, [appealOpen, appealToken]);

  if (!payload || !ban) return null;

  const remaining = !ban.isPermanent ? formatRemaining(ban.bannedUntil, t) : null;

  const submitAppeal = async (e: FormEvent) => {
    e.preventDefault();
    if (!appealToken) return;
    const content = appealText.trim();
    if (content.length < 10) {
      toast.error(t("sanction.appealMinError"));
      return;
    }
    setSending(true);
    try {
      const res = await fetch("/api/support/ban-appeal", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Appeal-Token": appealToken,
        },
        body: JSON.stringify({
          subject: t("sanction.appealDefaultSubject"),
          content,
        }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        throw new Error(data?.error || t("sanction.appealFailed"));
      }
      toast.success(t("sanction.appealSentToast"));
      setAppealText("");
      setTickets((prev) => {
        const exists = prev.some((x) => x.id === data.id);
        return exists ? prev.map((x) => (x.id === data.id ? data : x)) : [data, ...prev];
      });
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center bg-slate-950/75 p-4 backdrop-blur-sm">
      <div className="card flex max-h-[92vh] w-full max-w-lg flex-col overflow-hidden border-red-200 dark:border-red-900/60 shadow-2xl">
        <div className="flex items-center justify-between gap-3 bg-red-600 px-5 py-4 text-white">
          <div className="flex items-center gap-2.5">
            <span className="grid h-9 w-9 place-items-center rounded-xl bg-white/15">
              <Ban size={20} />
            </span>
            <div>
              <h2 className="text-base font-bold leading-tight">{t("sanction.banTitle")}</h2>
              <p className="text-xs text-red-100">
                {ban.isPermanent ? t("sanction.banPermanentSub") : t("sanction.banTempSub")}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t("common.close")}
            className="rounded-lg p-1.5 text-white/80 hover:bg-white/15 hover:text-white"
          >
            <X size={18} />
          </button>
        </div>

        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-5">
          <div className="rounded-xl border border-red-200 bg-red-50/80 p-4 dark:border-red-900/50 dark:bg-red-950/30">
            <p className="text-xs font-semibold uppercase tracking-wide text-red-700 dark:text-red-300">
              {t("sanction.banReasonLabel")}
            </p>
            <p className="mt-1.5 whitespace-pre-wrap text-sm font-medium text-red-950 dark:text-red-100">
              {ban.reason}
            </p>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 dark:border-slate-800 dark:bg-slate-800/50">
              <p className="flex items-center gap-1.5 text-xs font-medium text-slate-500 dark:text-slate-400">
                <Clock size={14} /> {t("sanction.banDurationLabel")}
              </p>
              <p className="mt-1 text-sm font-bold text-slate-900 dark:text-white">
                {ban.isPermanent
                  ? t("sanction.banPermanentVal")
                  : remaining
                  ? t("sanction.banRemaining", { time: remaining })
                  : t("sanction.banTimed")}
              </p>
            </div>

            <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 dark:border-slate-800 dark:bg-slate-800/50">
              <p className="text-xs font-medium text-slate-500 dark:text-slate-400">{t("sanction.banEndsAtLabel")}</p>
              <p className="mt-1 text-sm font-bold text-slate-900 dark:text-white">
                {ban.isPermanent
                  ? t("sanction.banIndefinite")
                  : ban.bannedUntil
                  ? formatDateTime(ban.bannedUntil, t.lang)
                  : "—"}
              </p>
            </div>
          </div>

          <p className="text-xs leading-relaxed text-slate-500 dark:text-slate-400">
            {t("sanction.banDescription")}
          </p>

          {appealToken && (
            <div className="border-t border-slate-200 pt-4 dark:border-slate-800">
              {!appealOpen ? (
                <button
                  type="button"
                  onClick={() => setAppealOpen(true)}
                  className="btn-secondary w-full"
                >
                  <LifeBuoy size={16} /> {t("sanction.appealOpenBtn")}
                </button>
              ) : (
                <div className="space-y-3">
                  <div className="flex items-center justify-between">
                    <h3 className="flex items-center gap-1.5 text-sm font-semibold text-slate-900 dark:text-white">
                      <LifeBuoy size={15} className="text-brand-600" /> {t("sanction.appealHeading")}
                    </h3>
                    <button
                      type="button"
                      onClick={() => setAppealOpen(false)}
                      className="text-xs font-medium text-slate-500 hover:text-slate-700 dark:text-slate-400"
                    >
                      {t("common.hide")}
                    </button>
                  </div>

                  {loadingTickets ? (
                    <div className="flex justify-center py-4 text-brand-600">
                      <Spinner />
                    </div>
                  ) : (
                    tickets.length > 0 && (
                      <div className="max-h-48 space-y-2 overflow-y-auto rounded-xl border border-slate-200 bg-slate-50 p-3 dark:border-slate-800 dark:bg-slate-800/40">
                        {tickets[0].messages?.map((m) => (
                          <div
                            key={m.id}
                            className={`rounded-lg px-3 py-2 text-xs ${
                              m.isAdminReply
                                ? "border border-brand-200 bg-brand-50 text-brand-950 dark:border-brand-800 dark:bg-brand-950/50 dark:text-brand-100"
                                : "bg-white text-slate-800 ring-1 ring-slate-200 dark:bg-slate-900 dark:text-slate-200 dark:ring-slate-700"
                            }`}
                          >
                            <div className="mb-0.5 flex items-center justify-between gap-2 text-[10px] font-semibold opacity-75">
                              <span>{m.isAdminReply ? t("sanction.appealAdminLabel") : t("common.you")}</span>
                              <span>{formatDateTime(m.createdAt, t.lang)}</span>
                            </div>
                            <p className="whitespace-pre-wrap">{m.content}</p>
                          </div>
                        ))}
                      </div>
                    )
                  )}

                  <form onSubmit={submitAppeal} className="space-y-2.5">
                    <textarea
                      className="input min-h-[84px] resize-none text-sm"
                      placeholder={t("sanction.appealPlaceholder")}
                      value={appealText}
                      onChange={(e) => setAppealText(e.target.value)}
                      maxLength={3000}
                      required
                    />
                    <button type="submit" disabled={sending || appealText.trim().length < 10} className="btn-primary w-full">
                      {sending ? <Spinner className="h-4 w-4" /> : <Send size={15} />}
                      {tickets.length > 0 ? t("sanction.appealAddReply") : t("sanction.appealSubmit")}
                    </button>
                  </form>
                </div>
              )}
            </div>
          )}
        </div>

        <div className="flex justify-end border-t border-slate-100 bg-slate-50/70 px-5 py-3 dark:border-slate-800 dark:bg-slate-900/50">
          <button type="button" onClick={onClose} className="btn-secondary btn-sm">
            {t("common.ok")}
          </button>
        </div>
      </div>
    </div>
  );
}

export function WarningModal({
  warning,
  remainingCount,
  onAcknowledged,
}: {
  warning: UserWarning | null;
  remainingCount: number;
  onAcknowledged: (id: number) => void;
}) {
  const t = useT();
  const [busy, setBusy] = useState(false);

  if (!warning) return null;

  const acknowledge = async () => {
    setBusy(true);
    try {
      await api(`/auth/warnings/${warning.id}/acknowledge`, { method: "POST" });
      onAcknowledged(warning.id);
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[95] flex items-center justify-center bg-slate-950/65 p-4 backdrop-blur-sm">
      <div className="card w-full max-w-md overflow-hidden border-amber-300 dark:border-amber-700/60 shadow-2xl">
        <div className="flex items-center gap-3 bg-amber-500 px-5 py-4 text-white">
          <span className="grid h-9 w-9 place-items-center rounded-xl bg-white/20">
            <AlertTriangle size={20} />
          </span>
          <div>
            <h2 className="text-base font-bold leading-tight">{t("sanction.warnTitle")}</h2>
            <p className="text-xs text-amber-50">
              {formatDateTime(warning.createdAt, t.lang)}
              {remainingCount > 1 ? ` · (${t("sanction.warnUnreadCount", { n: remainingCount })})` : ""}
            </p>
          </div>
        </div>

        <div className="space-y-4 p-5">
          <div className="rounded-xl border border-amber-200 bg-amber-50/80 p-4 dark:border-amber-800/60 dark:bg-amber-950/30">
            <p className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-amber-800 dark:text-amber-300">
              <ShieldAlert size={14} /> {t("sanction.warnReasonLabel")}
            </p>
            <p className="mt-1.5 whitespace-pre-wrap text-sm text-amber-950 dark:text-amber-100">
              {warning.reason}
            </p>
          </div>

          <p className="text-xs leading-relaxed text-slate-500 dark:text-slate-400">
            {t("sanction.warnDescription")}
          </p>

          <button type="button" onClick={acknowledge} disabled={busy} className="btn-primary w-full">
            {busy ? <Spinner className="h-4 w-4" /> : <CheckCircle2 size={16} />}
            {t("sanction.warnAckBtn")}
          </button>
        </div>
      </div>
    </div>
  );
}
