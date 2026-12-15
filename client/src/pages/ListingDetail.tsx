import { FormEvent, useEffect, useState } from "react";
import { Link, useLocation, useParams } from "react-router-dom";
import { AlertTriangle, ArrowLeft, CalendarCheck, Clock, ExternalLink, Flag, MapPin, MessageCircle, Pencil, Phone, SearchX } from "lucide-react";
import toast from "react-hot-toast";
import { api, ApiError } from "../api";
import { useAuth } from "../auth";
import { useT, formatDate, formatDateTime, formatPrice, formatTime, TFunction } from "../i18n";
import { Listing } from "../types";
import { locationText } from "../lib/format";
import PhotoGallery from "../components/PhotoGallery";
import MapView from "../components/MapView";
import ChatBox from "../components/ChatBox";
import ReportModal from "../components/ReportModal";
import { ListingSpecs, TypeBadge } from "../components/ListingCard";
import { EmptyState, Field, Modal, PageLoader, Spinner } from "../components/ui";

/** Local "yyyy-MM-ddTHH:mm" for <input type="datetime-local" min>. */
const localNow = () => {
  const d = new Date(Date.now() + 60 * 60 * 1000);
  d.setMinutes(d.getMinutes() - d.getTimezoneOffset());
  return d.toISOString().slice(0, 16);
};

const APPOINTMENT_ERROR_KEYS: Record<string, string> = {
  INVALID_DATE: "viewing.err.invalidDate",
  DATE_TOO_SOON: "viewing.err.tooSoon",
  DATE_TOO_FAR: "viewing.err.tooFar",
  APPOINTMENT_CONFLICT: "viewing.err.conflict",
  DUPLICATE_REQUEST: "viewing.err.duplicate",
  SAME_DATE: "viewing.err.sameDate",
  DATE_PASSED: "viewing.err.passed",
  MESSAGE_TOO_LONG: "viewing.err.messageTooLong",
};

interface AppointmentErr {
  code?: string;
  message: string;
}

function toAppointmentErr(err: unknown): AppointmentErr {
  if (err instanceof ApiError) return { code: err.code, message: err.message };
  return { message: (err as Error).message };
}

function resolveAppointmentError(err: AppointmentErr | null, t: TFunction): string | undefined {
  if (!err) return undefined;
  if (err.code && APPOINTMENT_ERROR_KEYS[err.code]) {
    return t(APPOINTMENT_ERROR_KEYS[err.code]);
  }
  const msg = err.message.toLowerCase();
  if (msg.includes("at least") && msg.includes("minutes in advance")) return t("viewing.err.tooSoon");
  if (msg.includes("at most") && msg.includes("days in advance")) return t("viewing.err.tooFar");
  if (msg.includes("conflicts with")) return t("viewing.err.conflict");
  if (msg.includes("already have an active viewing")) return t("viewing.err.duplicate");
  if (msg.includes("different date and time")) return t("viewing.err.sameDate");
  if (msg.includes("already passed")) return t("viewing.err.passed");
  if (msg.includes("invalid appointment date") || msg.includes("valid appointment date")) return t("viewing.err.invalidDate");
  if (msg.includes("cannot exceed")) return t("viewing.err.messageTooLong");
  return err.message;
}

function ViewingForm({ listingId }: { listingId: number }) {
  const t = useT();
  const [date, setDate] = useState("");
  const [note, setNote] = useState("");
  const [dateError, setDateError] = useState<AppointmentErr | null>(null);
  const [bookedSlots, setBookedSlots] = useState<string[]>([]);
  const [slotDuration, setSlotDuration] = useState(60);
  const [sending, setSending] = useState(false);

  useEffect(() => {
    api<{ booked: string[]; slotDurationMinutes?: number }>(`/appointments/listing/${listingId}/booked`)
      .then((res) => {
        setBookedSlots(res.booked);
        if (res.slotDurationMinutes) setSlotDuration(res.slotDurationMinutes);
      })
      .catch(() => setBookedSlots([]));
  }, [listingId]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!date) return;
    setDateError(null);
    setSending(true);
    try {
      await api("/appointments", { method: "POST", body: { listingId, date: new Date(date).toISOString(), message: note.trim() || undefined } });
      toast.success(t("viewing.sent"));
      setDate("");
      setNote("");
    } catch (err) {
      setDateError(toAppointmentErr(err));
    } finally {
      setSending(false);
    }
  };

  const errorText = resolveAppointmentError(dateError, t);

  const formatSlotRange = (iso: string) => {
    const endIso = new Date(new Date(iso).getTime() + slotDuration * 60 * 1000).toISOString();
    return `${formatDateTime(iso, t.lang)}-${formatTime(endIso, t.lang)}`;
  };

  return (
    <form onSubmit={submit} noValidate className="space-y-3">
      <Field label={t("viewing.date")} error={errorText}>
        <input
          type="datetime-local"
          className={`input ${errorText ? "input-error" : ""}`}
          min={localNow()}
          value={date}
          onChange={(e) => {
            setDate(e.target.value);
            if (dateError) setDateError(null);
          }}
          required
        />
      </Field>
      {bookedSlots.length > 0 && (
        <div className="rounded-xl border border-amber-200 bg-amber-50/70 p-2.5 text-xs text-amber-900 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200">
          <p className="font-semibold">{t("viewing.bookedTitle")}</p>
          <p className="mt-0.5 text-amber-700 dark:text-amber-300/90">{t("viewing.bookedHint")}</p>
          <ul className="mt-1.5 flex flex-wrap gap-1.5">
            {bookedSlots.slice(0, 6).map((iso) => (
              <li key={iso} className="rounded-md bg-white/80 px-2 py-0.5 font-medium text-amber-900 ring-1 ring-amber-200 dark:bg-slate-900/60 dark:text-amber-200 dark:ring-amber-500/30">
                {formatSlotRange(iso)}
              </li>
            ))}
          </ul>
        </div>
      )}
      <Field label={t("viewing.note")}>
        <textarea className="input min-h-[72px] resize-none" maxLength={500} placeholder={t("viewing.notePlaceholder")} value={note} onChange={(e) => setNote(e.target.value)} />
      </Field>
      <button className="btn-primary w-full" disabled={!date || sending}>
        {sending ? <Spinner className="h-4 w-4" /> : <CalendarCheck size={18} />}
        {t("viewing.request")}
      </button>
    </form>
  );
}

export default function ListingDetail() {
  const t = useT();
  const { id } = useParams();
  const location = useLocation();
  const { user } = useAuth();
  const [listing, setListing] = useState<Listing | null>(null);
  const [status, setStatus] = useState<"loading" | "ok" | "notFound" | "error">("loading");
  const [chatOpen, setChatOpen] = useState(false);
  const [reportOpen, setReportOpen] = useState(false);

  useEffect(() => {
    setStatus("loading");
    if (!/^\d+$/.test(id ?? "")) return setStatus("notFound");
    api<Listing>(`/listings/${id}`)
      .then((l) => {
        setListing(l);
        setStatus("ok");
      })
      .catch((e) => setStatus(e instanceof ApiError && e.status === 404 ? "notFound" : "error"));
  }, [id]);

  if (status === "loading") return <PageLoader />;
  if (status !== "ok" || !listing)
    return (
      <div className="page py-16">
        <EmptyState
          icon={<SearchX size={22} />}
          title={status === "notFound" ? t("detail.notFound") : t("common.loadError")}
          text={status === "notFound" ? t("detail.notFoundText") : undefined}
          action={
            <Link to="/search" className="btn-primary">
              {t("detail.backToListings")}
            </Link>
          }
        />
      </div>
    );

  const l = listing;
  const isOwner = user?.id === l.ownerId;

  return (
    <div className="page py-6">
      <Link to="/search" className="mb-4 inline-flex items-center gap-1.5 text-sm font-medium text-slate-600 dark:text-slate-300 hover:text-brand-700 dark:hover:text-brand-300">
        <ArrowLeft size={16} /> {t("detail.backToListings")}
      </Link>

      {l.status === "PENDING" && (
        <div className="mb-5 flex items-start gap-3 rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900 dark:border-amber-700/50 dark:bg-amber-950/30 dark:text-amber-200">
          <Clock size={18} className="mt-0.5 shrink-0" />
          <div>
            <p className="font-semibold">Bu ilan şu an admin onayı bekliyor</p>
            <p className="mt-0.5 text-xs opacity-90">
              İlanınız admin tarafından onaylandıktan sonra herkese açık aramalarda yayınlanacaktır. Şu an yalnızca siz önizleyebiliyorsunuz.
            </p>
          </div>
        </div>
      )}

      {l.status === "REJECTED" && (
        <div className="mb-5 flex items-start gap-3 rounded-2xl border border-red-200 bg-red-50 p-4 text-sm text-red-900 dark:border-red-800/50 dark:bg-red-950/30 dark:text-red-200">
          <AlertTriangle size={18} className="mt-0.5 shrink-0" />
          <div>
            <p className="font-semibold">Bu ilan admin tarafından reddedildi</p>
            {l.rejectionReason && (
              <p className="mt-1 text-xs">
                <b>Red sebebi:</b> {l.rejectionReason}
              </p>
            )}
            <p className="mt-1 text-xs opacity-90">
              İlanı düzenleyip kaydettiğinizde tekrar admin onayına gönderilir.
            </p>
          </div>
        </div>
      )}

      <div className="mb-5 flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <TypeBadge type={l.type} className="mb-2 bg-brand-50 dark:bg-brand-900/40 shadow-none ring-1 ring-brand-100 dark:ring-brand-800" />
          <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-white sm:text-3xl">{l.title}</h1>
          <p className="mt-1.5 flex items-center gap-1.5 text-slate-500 dark:text-slate-400">
            <MapPin size={16} /> {locationText(l)}
          </p>
        </div>
        <p className="text-sm text-slate-500 dark:text-slate-400">{t("detail.published", { date: formatDate(l.createdAt, t.lang) })}</p>
      </div>

      <div className="mb-8">
        <PhotoGallery photos={l.photos} title={l.title} />
      </div>

      <div className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_380px]">
        <div className="space-y-6">
          <section className="card p-5 sm:p-6">
            <h2 className="mb-4 text-lg font-semibold text-slate-900 dark:text-white">{t("detail.overview")}</h2>
            <dl className="grid grid-cols-2 gap-4 sm:grid-cols-4">
              {[
                [t("detail.price"), `${formatPrice(l.price, t.lang)} ${t("listing.perMonth")}`],
                [t("detail.area"), `${l.area} m²`],
                [t("detail.rooms"), String(l.rooms)],
                [t("detail.type"), t(`type.${l.type}`)],
              ].map(([k, v]) => (
                <div key={k} className="rounded-xl bg-slate-50 dark:bg-slate-800/50 p-3">
                  <dt className="text-xs font-medium uppercase tracking-wide text-slate-500 dark:text-slate-400">{k}</dt>
                  <dd className="mt-1 font-semibold text-slate-900 dark:text-white">{v}</dd>
                </div>
              ))}
            </dl>
            {l.description && (
              <>
                <h3 className="mb-2 mt-6 font-semibold text-slate-900 dark:text-white">{t("detail.description")}</h3>
                <p className="whitespace-pre-wrap leading-relaxed text-slate-600 dark:text-slate-300">{l.description}</p>
              </>
            )}
          </section>

          <section className="card p-5 sm:p-6">
            <div className="mb-1 flex items-center justify-between gap-3">
              <h2 className="text-lg font-semibold text-slate-900 dark:text-white">{t("detail.location")}</h2>
              <a
                href={`https://www.google.com/maps/search/?api=1&query=${l.lat},${l.lng}`}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 text-sm font-semibold text-brand-700 dark:text-brand-300 hover:underline"
              >
                {t("detail.openInMaps")} <ExternalLink size={14} />
              </a>
            </div>
            <p className="mb-4 text-sm text-slate-500 dark:text-slate-400">{[l.address, locationText(l)].filter(Boolean).join(" · ")}</p>
            <MapView className="h-72" markers={[{ id: l.id, lat: l.lat, lng: l.lng }]} center={{ lat: l.lat, lng: l.lng }} zoom={15} />
          </section>
        </div>

        <aside className="lg:sticky lg:top-24 lg:self-start">
          <div className="card space-y-5 p-5">
            <div>
              <span className="text-3xl font-bold text-slate-900 dark:text-white">{formatPrice(l.price, t.lang)}</span>
              <span className="ml-1 text-slate-500 dark:text-slate-400">{t("listing.perMonth")}</span>
              <ListingSpecs l={l} className="mt-2" />
            </div>

            <div className="flex items-center gap-3 rounded-xl bg-slate-50 dark:bg-slate-800/50 p-3">
              <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-brand-100 dark:bg-brand-900/60 font-bold text-brand-800 dark:text-brand-200">
                {l.owner?.name.charAt(0).toLocaleUpperCase("tr")}
              </span>
              <div className="min-w-0">
                <p className="text-xs text-slate-500 dark:text-slate-400">{t("detail.owner")}</p>
                <p className="truncate font-semibold text-slate-900 dark:text-white">{l.owner?.name}</p>
              </div>
              {l.owner?.phone && user && !isOwner && (
                <a href={`tel:${l.owner.phone}`} className="btn-secondary btn-sm ml-auto">
                  <Phone size={14} /> {l.owner.phone}
                </a>
              )}
            </div>

            {isOwner ? (
              <div className="space-y-3">
                <p className="rounded-xl bg-emerald-50 px-3 py-2 text-sm font-medium text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-300">{t("detail.yourListing")}</p>
                <Link to={`/listings/${l.id}/edit`} className="btn-secondary w-full">
                  <Pencil size={16} /> {t("detail.edit")}
                </Link>
              </div>
            ) : user ? (
              <>
                <div>
                  <h3 className="mb-3 font-semibold text-slate-900 dark:text-white">{t("viewing.title")}</h3>
                  <ViewingForm listingId={l.id} />
                </div>
                <button onClick={() => setChatOpen(true)} className="btn-secondary w-full">
                  <MessageCircle size={18} /> {t("detail.message")}
                </button>
                <button
                  type="button"
                  onClick={() => setReportOpen(true)}
                  className="btn-ghost btn-sm w-full text-slate-500 hover:text-red-600 dark:text-slate-400 dark:hover:text-red-400"
                >
                  <Flag size={14} /> İlanı Bildir / Şikayet Et
                </button>
              </>
            ) : (
              <div className="space-y-3 text-center">
                <p className="text-sm text-slate-600 dark:text-slate-300">{t("detail.loginToContact")}</p>
                <Link to="/login" state={{ from: location.pathname }} className="btn-primary w-full">
                  {t("nav.login")}
                </Link>
              </div>
            )}
          </div>
        </aside>
      </div>

      {user && !isOwner && (
        <>
          <Modal
            open={chatOpen}
            onClose={() => setChatOpen(false)}
            title={
              <span>
                {l.owner?.name} <span className="font-normal text-slate-500 dark:text-slate-400">· {l.title}</span>
              </span>
            }
          >
            <ChatBox listingId={l.id} otherUserId={l.ownerId} className="h-[60vh]" />
          </Modal>

          <ReportModal
            open={reportOpen}
            onClose={() => setReportOpen(false)}
            targetType="LISTING"
            listingId={l.id}
            previewText={l.title}
          />
        </>
      )}
    </div>
  );
}
