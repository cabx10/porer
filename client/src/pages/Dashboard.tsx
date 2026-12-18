import { FormEvent, useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { AlertTriangle, CalendarClock, Check, Clock, Eye, Home, ImageOff, Inbox, MessageCircle, Pencil, Plus, Send, Trash2, X } from "lucide-react";
import toast from "react-hot-toast";
import { api } from "../api";
import { useAuth } from "../auth";
import { useT, formatDateTime, formatPrice } from "../i18n";
import { Appointment, Listing, ListingModerationStatus } from "../types";
import { locationText } from "../lib/format";
import {
  AppointmentErr,
  getAppointmentError,
  localMinDateTime,
  MAX_RESCHEDULES_PER_PARTY,
  resolveAppointmentError,
  toAppointmentErr,
} from "../lib/appointments";
import { EmptyState, Field, Modal, PageLoader, Spinner, StatusBadge } from "../components/ui";

type Tab = "listings" | "incoming" | "requests";

function ListingModerationBadge({ status }: { status?: ListingModerationStatus }) {
  const t = useT();
  if (!status || status === "APPROVED") {
    return (
      <span className="inline-flex items-center rounded-full bg-emerald-50 px-2.5 py-0.5 text-xs font-semibold text-emerald-700 ring-1 ring-inset ring-emerald-200 dark:bg-emerald-500/10 dark:text-emerald-300 dark:ring-emerald-500/30">
        {t("listing.status.live")}
      </span>
    );
  }
  if (status === "PENDING") {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-2.5 py-0.5 text-xs font-semibold text-amber-700 ring-1 ring-inset ring-amber-200 dark:bg-amber-500/10 dark:text-amber-300 dark:ring-amber-500/30">
        <Clock size={11} /> {t("listing.status.pending")}
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 rounded-full bg-red-50 px-2.5 py-0.5 text-xs font-semibold text-red-700 ring-1 ring-inset ring-red-200 dark:bg-red-500/10 dark:text-red-300 dark:ring-red-500/30">
      <AlertTriangle size={11} /> {t("listing.status.rejected")}
    </span>
  );
}

function MyListings({ items, onDelete }: { items: Listing[]; onDelete: (l: Listing) => void }) {
  const t = useT();
  if (items.length === 0)
    return (
      <EmptyState
        icon={<Home size={22} />}
        title={t("dash.noListings")}
        text={t("dash.noListingsText")}
        action={
          <Link to="/listings/new" className="btn-primary">
            <Plus size={16} /> {t("nav.newListing")}
          </Link>
        }
      />
    );
  return (
    <div className="space-y-3">
      {items.map((l) => (
        <div key={l.id} className="card flex flex-col gap-4 p-3 sm:flex-row sm:items-center">
          <Link to={`/listings/${l.id}`} className="h-24 w-full shrink-0 overflow-hidden rounded-xl bg-slate-100 dark:bg-slate-800 sm:w-32">
            {l.photos[0] ? (
              <img src={l.photos[0]} alt="" className="h-full w-full object-cover" />
            ) : (
              <div className="grid h-full place-items-center text-slate-400">
                <ImageOff size={20} />
              </div>
            )}
          </Link>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <Link to={`/listings/${l.id}`} className="line-clamp-1 font-semibold text-slate-900 dark:text-white hover:text-brand-700 dark:hover:text-brand-300">
                {l.title}
              </Link>
              <ListingModerationBadge status={l.status} />
            </div>
            <p className="mt-0.5 line-clamp-1 text-sm text-slate-500 dark:text-slate-400">{locationText(l)}</p>
            <p className="mt-1.5 text-sm">
              <span className="font-bold text-slate-900 dark:text-white">{formatPrice(l.price, t.lang)}</span>
              <span className="text-slate-500 dark:text-slate-400">
                {" "}
                {t("listing.perMonth")} · {l.area} m² · {t("listing.roomsCount", { n: l.rooms })}
              </span>
            </p>
            {l.status === "REJECTED" && l.rejectionReason && (
              <p className="mt-2 rounded-lg border border-red-200 bg-red-50/80 px-3 py-1.5 text-xs text-red-800 dark:border-red-900/50 dark:bg-red-950/30 dark:text-red-200">
                <b>{t("listing.rejectionReason")}</b> {l.rejectionReason}
              </p>
            )}
          </div>
          <div className="flex gap-2 sm:flex-col lg:flex-row">
            <Link to={`/listings/${l.id}`} className="btn-ghost btn-sm flex-1">
              <Eye size={14} /> {t("dash.view")}
            </Link>
            <Link to={`/listings/${l.id}/edit`} className="btn-secondary btn-sm flex-1">
              <Pencil size={14} /> {t("dash.edit")}
            </Link>
            <button onClick={() => onDelete(l)} className="btn-danger btn-sm flex-1">
              <Trash2 size={14} /> {t("dash.delete")}
            </button>
          </div>
        </div>
      ))}
    </div>
  );
}

function ProposedNotice({ a }: { a: Appointment }) {
  const t = useT();
  if (a.status !== "RESCHEDULE_PROPOSED" || !a.proposedDate) return null;
  return (
    <div className="mt-2 rounded-lg border border-sky-200 bg-sky-50 px-3 py-2 text-sm text-sky-900 dark:border-sky-500/30 dark:bg-sky-500/10 dark:text-sky-200">
      <span className="font-medium">{a.proposedBy === "OWNER" ? t("dash.proposedByOwner") : t("dash.proposedBySeeker")}:</span>{" "}
      <b>{formatDateTime(a.proposedDate, t.lang)}</b>
    </div>
  );
}

interface MessagesLinkTarget {
  to: string;
  state: { otherUserName: string; listingTitle: string };
}

function RescheduleLimitNotice({ target }: { target?: MessagesLinkTarget }) {
  const t = useT();
  return (
    <p className="mt-2 flex items-center gap-1.5 rounded-lg border border-amber-200 bg-amber-50/80 px-3 py-2 text-xs text-amber-900 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200">
      <MessageCircle size={14} className="shrink-0" />
      <span>
        {t("dash.rescheduleLimitNotice")}{" "}
        <Link
          to={target?.to ?? "/messages"}
          state={target?.state}
          className="font-semibold underline hover:text-amber-700 dark:hover:text-amber-100"
        >
          {t("dash.goToMessages")}
        </Link>
      </span>
    </p>
  );
}

function OpenMessagesIconLink({ target }: { target: MessagesLinkTarget }) {
  const t = useT();
  return (
    <Link
      to={target.to}
      state={target.state}
      title={t("dash.openMessages")}
      aria-label={t("dash.openMessages")}
      className="btn-secondary btn-sm px-2.5"
    >
      <MessageCircle size={15} />
    </Link>
  );
}

function IncomingRequests({
  items,
  onDecide,
  onCancel,
  onReschedule,
  onRespondReschedule,
}: {
  items: Appointment[];
  onDecide: (id: number, status: "APPROVED" | "REJECTED") => Promise<void>;
  onCancel: (id: number) => Promise<void>;
  onReschedule: (a: Appointment, role: "OWNER" | "SEEKER") => void;
  onRespondReschedule: (id: number, action: "ACCEPT" | "DECLINE") => Promise<void>;
}) {
  const t = useT();
  const [busy, setBusy] = useState<number | null>(null);
  if (items.length === 0) return <EmptyState icon={<Inbox size={22} />} title={t("dash.noIncoming")} text={t("dash.noIncomingText")} />;

  const needsAction = (a: Appointment) => a.status === "PENDING" || (a.status === "RESCHEDULE_PROPOSED" && a.proposedBy === "SEEKER");
  const sorted = [...items].sort((a, b) => Number(needsAction(b)) - Number(needsAction(a)) || a.date.localeCompare(b.date));

  const runBusy = async (id: number, fn: () => Promise<void>) => {
    setBusy(id);
    try {
      await fn();
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="space-y-3">
      {sorted.map((r) => {
        const isFuture = new Date(r.date).getTime() > Date.now();
        const ownerUsed = r.ownerRescheduleCount ?? 0;
        const canOwnerReschedule = ownerUsed < MAX_RESCHEDULES_PER_PARTY;
        const isActiveForOwner = r.status === "PENDING" || (r.status === "APPROVED" && isFuture) || (r.status === "RESCHEDULE_PROPOSED" && r.proposedBy === "SEEKER");
        const msgTarget: MessagesLinkTarget | undefined = r.seeker?.id
          ? {
              to: `/messages?l=${r.listing.id}&u=${r.seeker.id}`,
              state: { otherUserName: r.seeker.name, listingTitle: r.listing.title },
            }
          : undefined;
        return (
          <div key={r.id} className="card flex flex-col gap-4 p-4 sm:flex-row sm:items-center">
            <div className="grid h-12 w-12 shrink-0 place-items-center rounded-xl bg-brand-50 dark:bg-brand-900/40 text-brand-700 dark:text-brand-300">
              <CalendarClock size={22} />
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-semibold text-slate-900 dark:text-white">{formatDateTime(r.date, t.lang)}</span>
                <StatusBadge status={r.status} />
              </div>
              <p className="mt-0.5 text-sm text-slate-600 dark:text-slate-300">
                <b className="font-medium text-slate-800 dark:text-slate-100">{r.seeker?.name}</b> · {r.seeker?.email}
              </p>
              <Link to={`/listings/${r.listing.id}`} className="mt-0.5 line-clamp-1 text-sm text-brand-700 dark:text-brand-300 hover:underline">
                {r.listing.title}
              </Link>
              <ProposedNotice a={r} />
              {isActiveForOwner && !canOwnerReschedule && <RescheduleLimitNotice target={msgTarget} />}
              {r.message && <p className="mt-2 rounded-lg bg-slate-50 dark:bg-slate-800/50 px-3 py-2 text-sm italic text-slate-600 dark:text-slate-300">“{r.message}”</p>}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {msgTarget && <OpenMessagesIconLink target={msgTarget} />}

              {r.status === "PENDING" && (
                <>
                  {canOwnerReschedule && (
                    <button disabled={busy === r.id} onClick={() => onReschedule(r, "OWNER")} className="btn-secondary btn-sm">
                      <Clock size={14} /> {t("dash.proposeTime")}
                    </button>
                  )}
                  <button disabled={busy === r.id} onClick={() => runBusy(r.id, () => onDecide(r.id, "REJECTED"))} className="btn-danger btn-sm">
                    <X size={14} /> {t("dash.reject")}
                  </button>
                  <button disabled={busy === r.id} onClick={() => runBusy(r.id, () => onDecide(r.id, "APPROVED"))} className="btn-primary btn-sm">
                    {busy === r.id ? <Spinner className="h-3.5 w-3.5" /> : <Check size={14} />} {t("dash.approve")}
                  </button>
                </>
              )}

              {r.status === "RESCHEDULE_PROPOSED" && r.proposedBy === "SEEKER" && (
                <>
                  {canOwnerReschedule && (
                    <button disabled={busy === r.id} onClick={() => onReschedule(r, "OWNER")} className="btn-secondary btn-sm">
                      <Clock size={14} /> {t("dash.proposeTime")}
                    </button>
                  )}
                  <button disabled={busy === r.id} onClick={() => runBusy(r.id, () => onRespondReschedule(r.id, "DECLINE"))} className="btn-danger btn-sm">
                    <X size={14} /> {t("dash.declineProposal")}
                  </button>
                  <button disabled={busy === r.id} onClick={() => runBusy(r.id, () => onRespondReschedule(r.id, "ACCEPT"))} className="btn-primary btn-sm">
                    {busy === r.id ? <Spinner className="h-3.5 w-3.5" /> : <Check size={14} />} {t("dash.acceptProposal")}
                  </button>
                </>
              )}

              {r.status === "RESCHEDULE_PROPOSED" && r.proposedBy === "OWNER" && (
                <>
                  <span className="text-xs font-medium text-slate-500 dark:text-slate-400">{t("dash.waitingResponse")}</span>
                  <button disabled={busy === r.id} onClick={() => runBusy(r.id, () => onCancel(r.id))} className="btn-ghost btn-sm text-red-600 dark:text-red-400">
                    <X size={14} /> {t("dash.cancelAppointment")}
                  </button>
                </>
              )}

              {r.status === "APPROVED" && isFuture && (
                <>
                  {canOwnerReschedule && (
                    <button disabled={busy === r.id} onClick={() => onReschedule(r, "OWNER")} className="btn-secondary btn-sm">
                      <Clock size={14} /> {t("dash.proposeTime")}
                    </button>
                  )}
                  <button disabled={busy === r.id} onClick={() => runBusy(r.id, () => onCancel(r.id))} className="btn-danger btn-sm">
                    {busy === r.id ? <Spinner className="h-3.5 w-3.5" /> : <X size={14} />} {t("dash.cancelAppointment")}
                  </button>
                </>
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
}

function MyRequests({
  items,
  onCancel,
  onReschedule,
  onRespondReschedule,
}: {
  items: Appointment[];
  onCancel: (id: number) => Promise<void>;
  onReschedule: (a: Appointment, role: "OWNER" | "SEEKER") => void;
  onRespondReschedule: (id: number, action: "ACCEPT" | "DECLINE") => Promise<void>;
}) {
  const t = useT();
  const [busy, setBusy] = useState<number | null>(null);
  if (items.length === 0)
    return (
      <EmptyState
        icon={<Send size={22} />}
        title={t("dash.noRequests")}
        text={t("dash.noRequestsText")}
        action={
          <Link to="/search" className="btn-primary">
            {t("nav.search")}
          </Link>
        }
      />
    );

  const needsAction = (a: Appointment) => a.status === "RESCHEDULE_PROPOSED" && a.proposedBy === "OWNER";
  const sorted = [...items].sort((a, b) => Number(needsAction(b)) - Number(needsAction(a)) || a.date.localeCompare(b.date));

  const runBusy = async (id: number, fn: () => Promise<void>) => {
    setBusy(id);
    try {
      await fn();
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="space-y-3">
      {sorted.map((a) => {
        const isFuture = new Date(a.date).getTime() > Date.now();
        const canModify = a.status === "PENDING" || (a.status === "APPROVED" && isFuture);
        const seekerUsed = a.seekerRescheduleCount ?? 0;
        const canSeekerReschedule = seekerUsed < MAX_RESCHEDULES_PER_PARTY;
        const isActiveForSeeker = canModify || (a.status === "RESCHEDULE_PROPOSED" && a.proposedBy === "OWNER");
        const msgTarget: MessagesLinkTarget | undefined = a.listing.ownerId
          ? {
              to: `/messages?l=${a.listing.id}&u=${a.listing.ownerId}`,
              state: { otherUserName: a.listing.owner?.name ?? t("detail.owner"), listingTitle: a.listing.title },
            }
          : undefined;
        return (
          <div key={a.id} className="card flex flex-col gap-3 p-4 sm:flex-row sm:items-center">
            <div className="grid h-12 w-12 shrink-0 place-items-center rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300">
              <CalendarClock size={22} />
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <Link to={`/listings/${a.listing.id}`} className="line-clamp-1 font-semibold text-slate-900 dark:text-white hover:text-brand-700 dark:hover:text-brand-300">
                  {a.listing.title}
                </Link>
                <StatusBadge status={a.status} />
              </div>
              <p className="mt-0.5 text-sm text-slate-600 dark:text-slate-300">
                {formatDateTime(a.date, t.lang)}
                {a.listing.city && ` · ${a.listing.city}`}
                {a.listing.price !== undefined && ` · ${formatPrice(a.listing.price, t.lang)} ${t("listing.perMonth")}`}
              </p>
              <ProposedNotice a={a} />
              {isActiveForSeeker && !canSeekerReschedule && <RescheduleLimitNotice target={msgTarget} />}
              {a.message && <p className="mt-2 rounded-lg bg-slate-50 dark:bg-slate-800/50 px-3 py-2 text-sm italic text-slate-600 dark:text-slate-300">“{a.message}”</p>}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {msgTarget && <OpenMessagesIconLink target={msgTarget} />}

              {a.status === "RESCHEDULE_PROPOSED" && a.proposedBy === "OWNER" && (
                <>
                  {canSeekerReschedule && (
                    <button disabled={busy === a.id} onClick={() => onReschedule(a, "SEEKER")} className="btn-secondary btn-sm">
                      <Clock size={14} /> {t("dash.proposeTime")}
                    </button>
                  )}
                  <button disabled={busy === a.id} onClick={() => runBusy(a.id, () => onRespondReschedule(a.id, "DECLINE"))} className="btn-danger btn-sm">
                    <X size={14} /> {t("dash.declineProposal")}
                  </button>
                  <button disabled={busy === a.id} onClick={() => runBusy(a.id, () => onRespondReschedule(a.id, "ACCEPT"))} className="btn-primary btn-sm">
                    {busy === a.id ? <Spinner className="h-3.5 w-3.5" /> : <Check size={14} />} {t("dash.acceptProposal")}
                  </button>
                </>
              )}

              {a.status === "RESCHEDULE_PROPOSED" && a.proposedBy === "SEEKER" && (
                <>
                  <span className="text-xs font-medium text-slate-500 dark:text-slate-400">{t("dash.waitingResponse")}</span>
                  <button disabled={busy === a.id} onClick={() => runBusy(a.id, () => onCancel(a.id))} className="btn-danger btn-sm">
                    {busy === a.id ? <Spinner className="h-3.5 w-3.5" /> : <X size={14} />} {t("dash.cancelAppointment")}
                  </button>
                </>
              )}

              {canModify && (
                <>
                  {canSeekerReschedule && (
                    <button disabled={busy === a.id} onClick={() => onReschedule(a, "SEEKER")} className="btn-secondary btn-sm">
                      <Clock size={14} /> {t("dash.changeTime")}
                    </button>
                  )}
                  <button disabled={busy === a.id} onClick={() => runBusy(a.id, () => onCancel(a.id))} className="btn-danger btn-sm">
                    {busy === a.id ? <Spinner className="h-3.5 w-3.5" /> : <X size={14} />} {t("dash.cancelAppointment")}
                  </button>
                </>
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
}

export default function Dashboard() {
  const t = useT();
  const { user } = useAuth();
  const [params, setParams] = useSearchParams();
  const tab = (params.get("tab") as Tab) || "listings";
  const [mine, setMine] = useState<Listing[] | null>(null);
  const [incoming, setIncoming] = useState<Appointment[]>([]);
  const [requests, setRequests] = useState<Appointment[]>([]);
  const [toDelete, setToDelete] = useState<Listing | null>(null);
  const [deleting, setDeleting] = useState(false);

  const [rescheduleTarget, setRescheduleTarget] = useState<{ appointment: Appointment; role: "OWNER" | "SEEKER" } | null>(null);
  const [newDate, setNewDate] = useState("");
  const [newNote, setNewNote] = useState("");
  const [rescheduleError, setRescheduleError] = useState<AppointmentErr | null>(null);
  const [rescheduling, setRescheduling] = useState(false);

  const load = () =>
    Promise.all([api<Listing[]>("/listings/mine"), api<Appointment[]>("/appointments/incoming"), api<Appointment[]>("/appointments/mine")])
      .then(([m, i, r]) => {
        setMine(m);
        setIncoming(i);
        setRequests(r);
      })
      .catch((e) => toast.error((e as Error).message));

  useEffect(() => {
    load();
  }, []);

  const mergeUpdated = (updated: Partial<Appointment> & { id: number }) => {
    setIncoming((list) => list.map((a) => (a.id === updated.id ? { ...a, ...updated } : a)));
    setRequests((list) => list.map((a) => (a.id === updated.id ? { ...a, ...updated } : a)));
  };

  const decide = async (id: number, status: "APPROVED" | "REJECTED") => {
    try {
      const res = await api<{ ok: boolean; appointment?: Appointment }>(`/appointments/${id}`, { method: "PATCH", body: { status } });
      mergeUpdated(res.appointment ? { id, status: res.appointment.status, proposedDate: res.appointment.proposedDate, proposedBy: res.appointment.proposedBy } : { id, status });
      toast.success(status === "APPROVED" ? t("dash.approved") : t("dash.rejected"));
    } catch (e) {
      toast.error(getAppointmentError(e, t));
    }
  };

  const cancelAppointment = async (id: number) => {
    try {
      await api(`/appointments/${id}/cancel`, { method: "PATCH" });
      mergeUpdated({ id, status: "CANCELLED", proposedDate: null, proposedBy: null });
      toast.success(t("dash.cancelled"));
    } catch (e) {
      toast.error(getAppointmentError(e, t));
    }
  };

  const openReschedule = (a: Appointment, role: "OWNER" | "SEEKER") => {
    setRescheduleTarget({ appointment: a, role });
    setNewDate("");
    setNewNote("");
    setRescheduleError(null);
  };

  const submitReschedule = async (e: FormEvent) => {
    e.preventDefault();
    if (!rescheduleTarget || !newDate) return;
    setRescheduleError(null);
    setRescheduling(true);
    try {
      const targetId = rescheduleTarget.appointment.id;
      const res = await api<{ ok: boolean; appointment: Appointment }>(`/appointments/${targetId}/reschedule`, {
        method: "PATCH",
        body: { date: new Date(newDate).toISOString(), message: newNote.trim() || undefined },
      });
      mergeUpdated({
        id: targetId,
        status: res.appointment.status,
        proposedDate: res.appointment.proposedDate,
        proposedBy: res.appointment.proposedBy,
        ownerRescheduleCount: res.appointment.ownerRescheduleCount,
        seekerRescheduleCount: res.appointment.seekerRescheduleCount,
        message: res.appointment.message,
      });
      toast.success(t("dash.rescheduleSent"));
      setRescheduleTarget(null);
    } catch (err) {
      setRescheduleError(toAppointmentErr(err));
    } finally {
      setRescheduling(false);
    }
  };

  const respondReschedule = async (id: number, action: "ACCEPT" | "DECLINE") => {
    try {
      const res = await api<{ ok: boolean; appointment: Appointment }>(`/appointments/${id}/reschedule/respond`, {
        method: "PATCH",
        body: { action },
      });
      mergeUpdated({
        id,
        date: res.appointment.date,
        status: res.appointment.status,
        proposedDate: res.appointment.proposedDate,
        proposedBy: res.appointment.proposedBy,
      });
      toast.success(action === "ACCEPT" ? t("dash.proposalAccepted") : t("dash.proposalDeclined"));
    } catch (e) {
      toast.error(getAppointmentError(e, t));
    }
  };

  const confirmDelete = async () => {
    if (!toDelete) return;
    setDeleting(true);
    try {
      await api(`/listings/${toDelete.id}`, { method: "DELETE" });
      setMine((list) => list?.filter((l) => l.id !== toDelete.id) ?? null);
      setIncoming((list) => list.filter((a) => a.listing.id !== toDelete.id));
      toast.success(t("dash.deleted"));
      setToDelete(null);
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setDeleting(false);
    }
  };

  if (mine === null) return <PageLoader />;

  const pendingIncoming = incoming.filter((a) => a.status === "PENDING" || (a.status === "RESCHEDULE_PROPOSED" && a.proposedBy === "SEEKER")).length;
  const pendingSeekerAction = requests.filter((a) => a.status === "RESCHEDULE_PROPOSED" && a.proposedBy === "OWNER").length;

  const tabs: { id: Tab; label: string; count: number; highlight?: boolean }[] = [
    { id: "listings", label: t("dash.tab.listings"), count: mine.length },
    { id: "incoming", label: t("dash.tab.incoming"), count: pendingIncoming, highlight: pendingIncoming > 0 },
    { id: "requests", label: t("dash.tab.requests"), count: requests.length, highlight: pendingSeekerAction > 0 },
  ];

  return (
    <div className="page max-w-5xl py-8">
      <div className="mb-6 flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-white">{t("dash.title")}</h1>
          <p className="mt-1 text-slate-500 dark:text-slate-400">{t("dash.greeting", { name: user?.name ?? "" })}</p>
        </div>
        <Link to="/listings/new" className="btn-primary self-start">
          <Plus size={18} /> {t("nav.newListing")}
        </Link>
      </div>

      <div className="mb-6 flex gap-1 overflow-x-auto overflow-y-hidden border-b border-slate-200 dark:border-slate-800 [scrollbar-width:none]">
        {tabs.map((tb) => (
          <button
            key={tb.id}
            onClick={() => setParams(tb.id === "listings" ? {} : { tab: tb.id })}
            className={`-mb-px flex items-center gap-2 whitespace-nowrap border-b-2 px-4 py-3 text-sm font-semibold transition ${
              tab === tb.id ? "border-brand-700 text-brand-800 dark:text-brand-200" : "border-transparent text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-100"
            }`}
          >
            {tb.label}
            <span
              className={`rounded-full px-2 py-0.5 text-xs ${
                tb.highlight ? "bg-amber-100 text-amber-800 dark:bg-amber-500/15 dark:text-amber-300" : tab === tb.id ? "bg-brand-100 dark:bg-brand-900/60 text-brand-800 dark:text-brand-200" : "bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300"
              }`}
            >
              {tb.count}
            </span>
          </button>
        ))}
      </div>

      {tab === "listings" && <MyListings items={mine} onDelete={setToDelete} />}
      {tab === "incoming" && (
        <IncomingRequests
          items={incoming}
          onDecide={decide}
          onCancel={cancelAppointment}
          onReschedule={openReschedule}
          onRespondReschedule={respondReschedule}
        />
      )}
      {tab === "requests" && (
        <MyRequests
          items={requests}
          onCancel={cancelAppointment}
          onReschedule={openReschedule}
          onRespondReschedule={respondReschedule}
        />
      )}

      <Modal open={rescheduleTarget !== null} onClose={() => { setRescheduleTarget(null); setRescheduleError(null); }} title={t("dash.rescheduleTitle")}>
        <form onSubmit={submitReschedule} noValidate className="space-y-4 p-5">
          <div className="space-y-1">
            <p className="text-sm text-slate-600 dark:text-slate-300">{t("dash.rescheduleHint")}</p>
            {rescheduleTarget && (
              <p className="text-xs font-medium text-brand-700 dark:text-brand-300">
                {t("dash.rescheduleRemaining", {
                  n: Math.max(
                    0,
                    MAX_RESCHEDULES_PER_PARTY -
                      (rescheduleTarget.role === "OWNER"
                        ? rescheduleTarget.appointment.ownerRescheduleCount ?? 0
                        : rescheduleTarget.appointment.seekerRescheduleCount ?? 0)
                  ),
                })}
              </p>
            )}
          </div>
          <Field label={t("viewing.date")} error={resolveAppointmentError(rescheduleError, t)}>
            <input
              type="datetime-local"
              className={`input ${rescheduleError ? "input-error" : ""}`}
              min={localMinDateTime()}
              value={newDate}
              onChange={(e) => {
                setNewDate(e.target.value);
                if (rescheduleError) setRescheduleError(null);
              }}
              required
            />
          </Field>
          <Field label={t("viewing.note")}>
            <textarea
              className="input min-h-[72px] resize-none"
              maxLength={500}
              placeholder={t("chat.newNotePlaceholder")}
              value={newNote}
              onChange={(e) => setNewNote(e.target.value)}
            />
          </Field>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setRescheduleTarget(null)} className="btn-secondary">
              {t("common.cancel")}
            </button>
            <button type="submit" disabled={!newDate || rescheduling} className="btn-primary">
              {rescheduling ? <Spinner className="h-4 w-4" /> : <Clock size={16} />} {t("dash.rescheduleSend")}
            </button>
          </div>
        </form>
      </Modal>

      <Modal open={toDelete !== null} onClose={() => setToDelete(null)} title={t("dash.deleteTitle")}>
        <div className="space-y-5 p-5">
          <p className="text-sm text-slate-600 dark:text-slate-300">{t("dash.deleteText", { title: toDelete?.title ?? "" })}</p>
          <div className="flex justify-end gap-2">
            <button onClick={() => setToDelete(null)} className="btn-secondary">
              {t("common.cancel")}
            </button>
            <button onClick={confirmDelete} disabled={deleting} className="btn bg-red-600 text-white hover:bg-red-700">
              {deleting ? <Spinner className="h-4 w-4" /> : <Trash2 size={16} />} {t("dash.delete")}
            </button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
