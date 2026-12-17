import { FormEvent, useCallback, useEffect, useRef, useState } from "react";
import { Ban, CalendarClock, Check, Clock, Flag, SendHorizontal, X } from "lucide-react";
import toast from "react-hot-toast";
import { api, ApiError } from "../api";
import { useAuth } from "../auth";
import { useSocket } from "../socket";
import { useT, formatDateTime, formatTime } from "../i18n";
import { Appointment, ConversationMessagesResponse, Message } from "../types";
import {
  AppointmentErr,
  getAppointmentError,
  localMinDateTime,
  MAX_RESCHEDULES_PER_PARTY,
  resolveAppointmentError,
  toAppointmentErr,
} from "../lib/appointments";
import ReportModal from "./ReportModal";
import { Field, Modal, Spinner, StatusBadge } from "./ui";

interface AppointmentContext {
  role: "OWNER" | "SEEKER" | null;
  appointment: Appointment | null;
  slotDurationMinutes: number;
  booked: string[];
}

const APPOINTMENT_PREFIXES = ["📅 ", "🔄 ", "✅ ", "❌ ", "🚫 "];
const isAppointmentMessage = (content: string) => APPOINTMENT_PREFIXES.some((p) => content.startsWith(p));

/** Conversation with one user about one listing (listingId 0 = general). */
export default function ChatBox({
  listingId,
  otherUserId,
  initialOtherUserBanned = false,
  onSent,
  onAppointmentChange,
  className = "",
}: {
  listingId: number;
  otherUserId: number;
  initialOtherUserBanned?: boolean;
  onSent?: () => void;
  onAppointmentChange?: () => void;
  className?: string;
}) {
  const t = useT();
  const { user } = useAuth();
  const socket = useSocket();
  const [messages, setMessages] = useState<Message[] | null>(null);
  const [otherUserBanned, setOtherUserBanned] = useState<boolean>(initialOtherUserBanned);
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const bottomRef = useRef<HTMLDivElement>(null);

  const [reportMsg, setReportMsg] = useState<Message | null>(null);

  const [apptContext, setApptContext] = useState<AppointmentContext | null>(null);
  const [apptModalOpen, setApptModalOpen] = useState(false);
  const [apptDate, setApptDate] = useState("");
  const [apptNote, setApptNote] = useState("");
  const [apptErr, setApptErr] = useState<AppointmentErr | null>(null);
  const [apptSubmitting, setApptSubmitting] = useState(false);
  const [apptActionBusy, setApptActionBusy] = useState(false);

  const loadContext = useCallback(() => {
    if (!listingId || !otherUserId) {
      setApptContext(null);
      return;
    }
    api<AppointmentContext>(`/appointments/context/${listingId}/${otherUserId}`)
      .then(setApptContext)
      .catch(() => setApptContext(null));
  }, [listingId, otherUserId]);

  useEffect(() => {
    setOtherUserBanned(initialOtherUserBanned);
  }, [initialOtherUserBanned]);

  useEffect(() => {
    setMessages(null);
    api<ConversationMessagesResponse | Message[]>(`/messages/${listingId}/${otherUserId}`)
      .then((res) => {
        if (Array.isArray(res)) {
          setMessages(res);
        } else {
          setMessages(res.messages);
          setOtherUserBanned(Boolean(res.otherUserBanned));
        }
      })
      .catch(() => setMessages([]));
  }, [listingId, otherUserId]);

  useEffect(() => {
    loadContext();
  }, [loadContext]);

  useEffect(() => {
    if (!socket) return;
    const onMessage = (m: Message) => {
      if ((m.listingId ?? 0) === listingId && m.senderId === otherUserId) {
        setMessages((prev) => {
          if (!prev) return [m];
          if (prev.some((existing) => existing.id === m.id)) return prev;
          return [...prev, m];
        });
        if (isAppointmentMessage(m.content)) {
          loadContext();
          onAppointmentChange?.();
        }
      }
    };
    const onBanStatusChanged = (payload: { userId?: number; isBanned?: boolean }) => {
      if (payload?.userId === otherUserId) {
        const banned = Boolean(payload.isBanned);
        setOtherUserBanned(banned);
        if (banned) {
          setApptModalOpen(false);
        }
      }
    };
    socket.on("new_message", onMessage);
    socket.on("user_ban_status_changed", onBanStatusChanged);
    return () => {
      socket.off("new_message", onMessage);
      socket.off("user_ban_status_changed", onBanStatusChanged);
    };
  }, [socket, listingId, otherUserId, loadContext, onAppointmentChange]);

  // Track active conversation room so the server skips redundant email notifications while this chat is open.
  useEffect(() => {
    if (!socket) return;
    const payload = { listingId, otherUserId };
    const announceActive = () => socket.emit("chat:active", payload);
    if (socket.connected) announceActive();
    socket.on("connect", announceActive);
    return () => {
      socket.off("connect", announceActive);
      socket.emit("chat:inactive", payload);
    };
  }, [socket, listingId, otherUserId]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ block: "end" });
  }, [messages]);

  const appendChatMessage = (m?: Message) => {
    if (!m) return;
    setMessages((prev) => {
      if (!prev) return [m];
      if (prev.some((existing) => existing.id === m.id)) return prev;
      return [...prev, m];
    });
    onSent?.();
  };

  const send = async (e: FormEvent) => {
    e.preventDefault();
    const content = text.trim();
    if (!content || sending || otherUserBanned) return;
    setSending(true);
    try {
      const m = await api<Message>("/messages", {
        method: "POST",
        body: { receiverId: otherUserId, content, listingId: listingId || null },
      });
      appendChatMessage(m);
      setText("");
    } catch (err) {
      if (err instanceof ApiError && err.code === "RECIPIENT_BANNED") {
        setOtherUserBanned(true);
        toast.error(t("messages.recipientSuspendedTitle"));
      } else {
        toast.error((err as Error).message);
      }
    } finally {
      setSending(false);
    }
  };

  const openApptModal = () => {
    setApptDate("");
    setApptNote("");
    setApptErr(null);
    setApptModalOpen(true);
    loadContext();
  };

  const submitCreateAppointment = async (e: FormEvent) => {
    e.preventDefault();
    if (!apptDate || !apptContext?.role || apptSubmitting) return;
    setApptErr(null);
    setApptSubmitting(true);
    try {
      const res = await api<Appointment & { chatMessage?: Message }>("/appointments", {
        method: "POST",
        body: {
          listingId,
          date: new Date(apptDate).toISOString(),
          message: apptNote.trim() || undefined,
          ...(apptContext.role === "OWNER" ? { seekerId: otherUserId } : {}),
        },
      });
      appendChatMessage(res.chatMessage);
      toast.success(apptContext.role === "OWNER" ? t("chat.ownerProposalSent") : t("viewing.sent"));
      setApptModalOpen(false);
      loadContext();
      onAppointmentChange?.();
    } catch (err) {
      setApptErr(toAppointmentErr(err));
    } finally {
      setApptSubmitting(false);
    }
  };

  const submitReschedule = async (e: FormEvent) => {
    e.preventDefault();
    const active = apptContext?.appointment;
    if (!active || !apptDate || apptSubmitting) return;
    setApptErr(null);
    setApptSubmitting(true);
    try {
      const res = await api<{ ok: boolean; appointment: Appointment; chatMessage?: Message }>(`/appointments/${active.id}/reschedule`, {
        method: "PATCH",
        body: {
          date: new Date(apptDate).toISOString(),
          message: apptNote.trim() || undefined,
        },
      });
      appendChatMessage(res.chatMessage);
      toast.success(t("dash.rescheduleSent"));
      setApptModalOpen(false);
      loadContext();
      onAppointmentChange?.();
    } catch (err) {
      setApptErr(toAppointmentErr(err));
    } finally {
      setApptSubmitting(false);
    }
  };

  const runApptAction = async (fn: () => Promise<{ chatMessage?: Message }>, successMsg: string) => {
    setApptActionBusy(true);
    try {
      const res = await fn();
      appendChatMessage(res.chatMessage);
      toast.success(successMsg);
      setApptModalOpen(false);
      loadContext();
      onAppointmentChange?.();
    } catch (err) {
      toast.error(getAppointmentError(err, t));
    } finally {
      setApptActionBusy(false);
    }
  };

  const activeAppt = apptContext?.appointment ?? null;
  const role = apptContext?.role ?? null;
  const needsMyAction = Boolean(
    activeAppt &&
      role &&
      ((activeAppt.status === "PENDING" && role === "OWNER") ||
        (activeAppt.status === "RESCHEDULE_PROPOSED" && activeAppt.proposedBy !== role))
  );

  const isFutureActive = activeAppt ? new Date(activeAppt.date).getTime() > Date.now() : false;
  const usedReschedules = activeAppt && role
    ? role === "OWNER"
      ? activeAppt.ownerRescheduleCount ?? 0
      : activeAppt.seekerRescheduleCount ?? 0
    : 0;
  const remainingReschedules = Math.max(0, MAX_RESCHEDULES_PER_PARTY - usedReschedules);
  const waitingOtherResponse = Boolean(activeAppt && role && activeAppt.status === "RESCHEDULE_PROPOSED" && activeAppt.proposedBy === role);
  const canRescheduleNow = Boolean(
    activeAppt &&
      !waitingOtherResponse &&
      remainingReschedules > 0 &&
      (activeAppt.status === "PENDING" || activeAppt.status === "RESCHEDULE_PROPOSED" || (activeAppt.status === "APPROVED" && isFutureActive))
  );

  const modalTitle = activeAppt
    ? t("chat.appointmentManageTitle")
    : role === "OWNER"
      ? t("chat.appointmentProposeTitle")
      : t("chat.appointmentCreateTitle");

  return (
    <div className={`flex min-h-0 flex-col ${className}`}>
      <div className="min-h-0 flex-1 space-y-2 overflow-y-auto bg-slate-50 dark:bg-slate-800/50 p-4">
        {messages === null ? (
          <div className="grid h-full place-items-center text-brand-700 dark:text-brand-300">
            <Spinner />
          </div>
        ) : messages.length === 0 ? (
          <p className="py-10 text-center text-sm text-slate-500 dark:text-slate-400">{t("messages.startHint")}</p>
        ) : (
          messages.map((m) => {
            const mine = m.senderId === user?.id;
            const apptMsg = isAppointmentMessage(m.content);
            const [firstLine, ...restLines] = m.content.split("\n");
            return (
              <div key={m.id} className={`group flex items-end gap-1.5 ${mine ? "justify-end" : "justify-start"}`}>
                <div
                  className={`max-w-[78%] rounded-2xl px-3.5 py-2 text-sm shadow-sm ${
                    mine
                      ? "rounded-br-md bg-brand-700 text-white"
                      : apptMsg
                        ? "rounded-bl-md bg-brand-50/70 dark:bg-brand-950/60 text-slate-800 dark:text-slate-100 ring-1 ring-brand-200 dark:ring-brand-800"
                        : "rounded-bl-md bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-100 ring-1 ring-slate-200 dark:ring-slate-700"
                  }`}
                >
                  {apptMsg ? (
                    <div className="space-y-1">
                      <p className="font-semibold break-words">{firstLine}</p>
                      {restLines.length > 0 && (
                        <p className={`whitespace-pre-wrap break-words text-xs ${mine ? "text-brand-100" : "text-slate-600 dark:text-slate-300"}`}>
                          {restLines.join("\n")}
                        </p>
                      )}
                    </div>
                  ) : (
                    <p className="whitespace-pre-wrap break-words">{m.content}</p>
                  )}
                  <p className={`mt-1 text-right text-[10px] ${mine ? "text-brand-100" : "text-slate-400"}`}>{formatTime(m.createdAt, t.lang)}</p>
                </div>
                {!mine && !apptMsg && (
                  <button
                    type="button"
                    onClick={() => setReportMsg(m)}
                    title={t("chat.reportMessage")}
                    aria-label={t("chat.reportMessage")}
                    className="rounded-lg p-1 text-slate-400 opacity-0 transition hover:bg-red-50 hover:text-red-600 group-hover:opacity-100 focus:opacity-100 dark:hover:bg-red-950/40 dark:hover:text-red-400"
                  >
                    <Flag size={13} />
                  </button>
                )}
              </div>
            );
          })
        )}
        <div ref={bottomRef} />
      </div>

      {otherUserBanned ? (
        <div
          role="status"
          className="flex items-start gap-3 border-t border-red-200 bg-red-50/90 px-4 py-3 text-red-900 dark:border-red-900/50 dark:bg-red-950/40 dark:text-red-200"
        >
          <Ban size={18} className="mt-0.5 shrink-0 text-red-600 dark:text-red-400" />
          <div className="min-w-0 text-sm">
            <p className="font-semibold">{t("messages.recipientSuspendedTitle")}</p>
            <p className="mt-0.5 text-xs text-red-800/90 dark:text-red-200/80">{t("messages.recipientSuspendedText")}</p>
          </div>
        </div>
      ) : (
        <form onSubmit={send} className="flex gap-2 border-t border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3">
          {listingId > 0 && role && (
            <button
              type="button"
              onClick={openApptModal}
              title={t("chat.appointmentTooltip")}
              aria-label={t("chat.appointmentTooltip")}
              className="btn-secondary relative shrink-0 px-3"
            >
              <CalendarClock size={18} />
              {activeAppt && (
                <span
                  className={`absolute -right-0.5 -top-0.5 h-2.5 w-2.5 rounded-full ring-2 ring-white dark:ring-slate-900 ${
                    needsMyAction ? "bg-amber-500" : "bg-brand-600"
                  }`}
                />
              )}
            </button>
          )}
          <input className="input" value={text} onChange={(e) => setText(e.target.value)} placeholder={t("messages.placeholder")} maxLength={2000} />
          <button className="btn-primary px-3.5" disabled={!text.trim() || sending} aria-label={t("messages.send")}>
            {sending ? <Spinner className="h-4 w-4" /> : <SendHorizontal size={18} />}
          </button>
        </form>
      )}

      <ReportModal
        open={reportMsg !== null}
        onClose={() => setReportMsg(null)}
        targetType="MESSAGE"
        messageId={reportMsg?.id}
        previewText={reportMsg?.content}
      />

      <Modal open={apptModalOpen} onClose={() => { setApptModalOpen(false); setApptErr(null); }} title={modalTitle}>
        <div className="space-y-4 p-5">
          {!activeAppt ? (
            <form onSubmit={submitCreateAppointment} noValidate className="space-y-4">
              {role === "OWNER" && <p className="text-sm text-slate-600 dark:text-slate-300">{t("chat.ownerProposalHint")}</p>}
              {apptContext && apptContext.booked.length > 0 && (
                <div className="rounded-xl border border-amber-200 bg-amber-50/70 p-3 dark:border-amber-500/30 dark:bg-amber-500/10">
                  <p className="flex items-center gap-1.5 text-xs font-semibold text-amber-900 dark:text-amber-200">
                    <Clock size={13} /> {t("viewing.bookedTitle")}
                  </p>
                  <ul className="mt-1.5 flex flex-wrap gap-1.5">
                    {apptContext.booked.slice(0, 8).map((iso) => (
                      <li key={iso} className="rounded-md bg-white/80 px-2 py-0.5 text-xs font-medium text-amber-900 ring-1 ring-amber-200 dark:bg-slate-900/60 dark:text-amber-200 dark:ring-amber-500/30">
                        {formatDateTime(iso, t.lang)}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              <Field label={t("viewing.date")} error={resolveAppointmentError(apptErr, t)}>
                <input
                  type="datetime-local"
                  className={`input ${apptErr ? "input-error" : ""}`}
                  min={localMinDateTime()}
                  value={apptDate}
                  onChange={(e) => {
                    setApptDate(e.target.value);
                    if (apptErr) setApptErr(null);
                  }}
                  required
                />
              </Field>
              <Field label={t("viewing.note")}>
                <textarea
                  className="input min-h-[76px] resize-none"
                  maxLength={500}
                  placeholder={t("viewing.notePlaceholder")}
                  value={apptNote}
                  onChange={(e) => setApptNote(e.target.value)}
                />
              </Field>
              <div className="flex justify-end gap-2">
                <button type="button" onClick={() => setApptModalOpen(false)} className="btn-secondary">
                  {t("common.cancel")}
                </button>
                <button type="submit" disabled={!apptDate || apptSubmitting} className="btn-primary">
                  {apptSubmitting ? <Spinner className="h-4 w-4" /> : <CalendarClock size={16} />}{" "}
                  {role === "OWNER" ? t("chat.sendProposal") : t("viewing.request")}
                </button>
              </div>
            </form>
          ) : (
            <div className="space-y-4">
              <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3.5 dark:border-slate-800 dark:bg-slate-800/40">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                    {t("chat.currentAppointment")}
                  </span>
                  <StatusBadge status={activeAppt.status} />
                </div>
                <p className="mt-1.5 font-semibold text-slate-900 dark:text-white">{formatDateTime(activeAppt.date, t.lang)}</p>
                {activeAppt.status === "RESCHEDULE_PROPOSED" && activeAppt.proposedDate && (
                  <div className="mt-2 rounded-lg border border-sky-200 bg-sky-50 px-3 py-2 text-xs text-sky-900 dark:border-sky-500/30 dark:bg-sky-500/10 dark:text-sky-200">
                    <span className="font-medium">
                      {activeAppt.proposedBy === "OWNER" ? t("dash.proposedByOwner") : t("dash.proposedBySeeker")}:
                    </span>{" "}
                    <b>{formatDateTime(activeAppt.proposedDate, t.lang)}</b>
                  </div>
                )}
                {activeAppt.message && (
                  <p className="mt-2 rounded-lg bg-white dark:bg-slate-900 px-3 py-2 text-xs italic text-slate-600 dark:text-slate-300 ring-1 ring-slate-200/80 dark:ring-slate-700/80">
                    “{activeAppt.message}”
                  </p>
                )}

                <div className="mt-3 flex flex-wrap items-center gap-2">
                  {activeAppt.status === "PENDING" && role === "OWNER" && (
                    <>
                      <button
                        type="button"
                        disabled={apptActionBusy}
                        onClick={() =>
                          runApptAction(
                            () => api(`/appointments/${activeAppt.id}`, { method: "PATCH", body: { status: "APPROVED" } }),
                            t("dash.approved")
                          )
                        }
                        className="btn-primary btn-sm"
                      >
                        {apptActionBusy ? <Spinner className="h-3.5 w-3.5" /> : <Check size={14} />} {t("dash.approve")}
                      </button>
                      <button
                        type="button"
                        disabled={apptActionBusy}
                        onClick={() =>
                          runApptAction(
                            () => api(`/appointments/${activeAppt.id}`, { method: "PATCH", body: { status: "REJECTED" } }),
                            t("dash.rejected")
                          )
                        }
                        className="btn-danger btn-sm"
                      >
                        <X size={14} /> {t("dash.reject")}
                      </button>
                    </>
                  )}

                  {activeAppt.status === "RESCHEDULE_PROPOSED" && activeAppt.proposedBy !== role && (
                    <>
                      <button
                        type="button"
                        disabled={apptActionBusy}
                        onClick={() =>
                          runApptAction(
                            () => api(`/appointments/${activeAppt.id}/reschedule/respond`, { method: "PATCH", body: { action: "ACCEPT" } }),
                            t("dash.proposalAccepted")
                          )
                        }
                        className="btn-primary btn-sm"
                      >
                        {apptActionBusy ? <Spinner className="h-3.5 w-3.5" /> : <Check size={14} />} {t("dash.acceptProposal")}
                      </button>
                      <button
                        type="button"
                        disabled={apptActionBusy}
                        onClick={() =>
                          runApptAction(
                            () => api(`/appointments/${activeAppt.id}/reschedule/respond`, { method: "PATCH", body: { action: "DECLINE" } }),
                            t("dash.proposalDeclined")
                          )
                        }
                        className="btn-danger btn-sm"
                      >
                        <X size={14} /> {t("dash.declineProposal")}
                      </button>
                    </>
                  )}

                  {waitingOtherResponse && (
                    <span className="text-xs font-medium text-slate-500 dark:text-slate-400">{t("dash.waitingResponse")}</span>
                  )}

                  {(activeAppt.status === "PENDING" ||
                    activeAppt.status === "RESCHEDULE_PROPOSED" ||
                    (activeAppt.status === "APPROVED" && isFutureActive)) && (
                    <button
                      type="button"
                      disabled={apptActionBusy}
                      onClick={() =>
                        runApptAction(
                          () => api(`/appointments/${activeAppt.id}/cancel`, { method: "PATCH" }),
                          t("dash.cancelled")
                        )
                      }
                      className="btn-ghost btn-sm text-red-600 dark:text-red-400"
                    >
                      <X size={14} /> {t("dash.cancelAppointment")}
                    </button>
                  )}
                </div>
              </div>

              {canRescheduleNow ? (
                <form onSubmit={submitReschedule} noValidate className="space-y-3 border-t border-slate-200 dark:border-slate-800 pt-4">
                  <div className="space-y-0.5">
                    <h4 className="text-sm font-semibold text-slate-900 dark:text-white">{t("chat.proposeNewTime")}</h4>
                    <p className="text-xs font-medium text-brand-700 dark:text-brand-300">
                      {t("dash.rescheduleRemaining", { n: remainingReschedules })}
                    </p>
                  </div>
                  {apptContext && apptContext.booked.length > 0 && (
                    <div className="rounded-xl border border-amber-200 bg-amber-50/70 p-2.5 dark:border-amber-500/30 dark:bg-amber-500/10">
                      <p className="flex items-center gap-1.5 text-xs font-semibold text-amber-900 dark:text-amber-200">
                        <Clock size={12} /> {t("viewing.bookedTitle")}
                      </p>
                      <ul className="mt-1 flex flex-wrap gap-1">
                        {apptContext.booked.slice(0, 6).map((iso) => (
                          <li key={iso} className="rounded bg-white/80 px-2 py-0.5 text-[11px] font-medium text-amber-900 ring-1 ring-amber-200 dark:bg-slate-900/60 dark:text-amber-200 dark:ring-amber-500/30">
                            {formatDateTime(iso, t.lang)}
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                  <Field label={t("viewing.date")} error={resolveAppointmentError(apptErr, t)}>
                    <input
                      type="datetime-local"
                      className={`input ${apptErr ? "input-error" : ""}`}
                      min={localMinDateTime()}
                      value={apptDate}
                      onChange={(e) => {
                        setApptDate(e.target.value);
                        if (apptErr) setApptErr(null);
                      }}
                      required
                    />
                  </Field>
                  <Field label={t("viewing.note")}>
                    <textarea
                      className="input min-h-[72px] resize-none"
                      maxLength={500}
                      placeholder={t("chat.newNotePlaceholder")}
                      value={apptNote}
                      onChange={(e) => setApptNote(e.target.value)}
                    />
                  </Field>
                  <div className="flex justify-end gap-2">
                    <button type="button" onClick={() => setApptModalOpen(false)} className="btn-secondary">
                      {t("common.cancel")}
                    </button>
                    <button type="submit" disabled={!apptDate || apptSubmitting} className="btn-primary">
                      {apptSubmitting ? <Spinner className="h-4 w-4" /> : <Clock size={16} />} {t("dash.rescheduleSend")}
                    </button>
                  </div>
                </form>
              ) : (
                !waitingOtherResponse &&
                remainingReschedules === 0 && (
                  <p className="rounded-lg border border-amber-200 bg-amber-50/80 px-3 py-2 text-xs text-amber-900 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200">
                    {t("viewing.err.rescheduleLimit")}
                  </p>
                )
              )}
            </div>
          )}
        </div>
      </Modal>
    </div>
  );
}
