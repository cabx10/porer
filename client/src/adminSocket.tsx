import { createContext, ReactNode, useContext, useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { io, Socket } from "socket.io-client";
import toast from "react-hot-toast";
import { Ban, Flag, Home, LifeBuoy, X } from "lucide-react";
import { ADMIN_TOKEN_KEY } from "./adminApi";
import { useAdminAuth } from "./adminAuth";
import { useT } from "./i18n";

export type AdminLiveEventScope = "listings" | "reports" | "tickets" | "users" | "admins" | "audit";

export type AdminLiveEventType =
  | "listing_pending"
  | "listing_edited"
  | "listing_updated"
  | "report_created"
  | "report_updated"
  | "ticket_created"
  | "ticket_reply"
  | "ticket_updated"
  | "ban_appeal"
  | "user_created"
  | "user_sanctioned"
  | "admin_changed";

export interface AdminLiveEvent {
  type: AdminLiveEventType;
  scope: AdminLiveEventScope;
  entityId?: number;
  actorName?: string;
  title?: string;
  notify?: boolean;
}

interface AdminSocketContextValue {
  socket: Socket | null;
  connected: boolean;
}

const AdminSocketContext = createContext<AdminSocketContextValue>({
  socket: null,
  connected: false,
});

function playAdminTone() {
  try {
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = "sine";
    osc.frequency.setValueAtTime(587.33, now);
    osc.frequency.exponentialRampToValueAtTime(880, now + 0.09);
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(0.05, now + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.18);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.19);
    osc.onended = () => ctx.close().catch(() => {});
  } catch {
    // Ignore autoplay / AudioContext restrictions
  }
}

export function AdminSocketProvider({ children }: { children: ReactNode }) {
  const { admin } = useAdminAuth();
  const navigate = useNavigate();
  const t = useT();
  const tRef = useRef(t);
  tRef.current = t;

  const [socket, setSocket] = useState<Socket | null>(null);
  const [connected, setConnected] = useState(false);

  useEffect(() => {
    if (!admin) {
      setSocket(null);
      setConnected(false);
      return;
    }
    const token = localStorage.getItem(ADMIN_TOKEN_KEY);
    if (!token) return;

    const s = io({ auth: { token, scope: "admin" } });
    const onConnect = () => setConnected(true);
    const onDisconnect = () => setConnected(false);

    const onAdminEvent = (event: AdminLiveEvent) => {
      if (!event?.notify) return;

      playAdminTone();
      const tr = tRef.current;

      let heading = "";
      let targetPath = "/admin";
      let iconEl = <Home size={17} />;
      let iconBg = "bg-amber-100 text-amber-700 dark:bg-amber-900/50 dark:text-amber-300";

      switch (event.type) {
        case "listing_pending":
          heading = tr("admin.live.listingPending");
          targetPath = "/admin/listings?status=PENDING";
          iconEl = <Home size={17} />;
          iconBg = "bg-amber-100 text-amber-700 dark:bg-amber-900/50 dark:text-amber-300";
          break;
        case "listing_edited":
          heading = tr("admin.live.listingEdited");
          targetPath = "/admin/listings?status=PENDING";
          iconEl = <Home size={17} />;
          iconBg = "bg-amber-100 text-amber-700 dark:bg-amber-900/50 dark:text-amber-300";
          break;
        case "report_created":
          heading = tr("admin.live.reportCreated");
          targetPath = "/admin/reports";
          iconEl = <Flag size={17} />;
          iconBg = "bg-red-100 text-red-700 dark:bg-red-900/50 dark:text-red-300";
          break;
        case "ban_appeal":
          heading = tr("admin.live.banAppeal");
          targetPath = "/admin/tickets";
          iconEl = <Ban size={17} />;
          iconBg = "bg-rose-100 text-rose-700 dark:bg-rose-900/50 dark:text-rose-300";
          break;
        case "ticket_created":
          heading = tr("admin.live.ticketCreated");
          targetPath = "/admin/tickets";
          iconEl = <LifeBuoy size={17} />;
          iconBg = "bg-sky-100 text-sky-700 dark:bg-sky-900/50 dark:text-sky-300";
          break;
        case "ticket_reply":
          heading = tr("admin.live.ticketReply");
          targetPath = "/admin/tickets";
          iconEl = <LifeBuoy size={17} />;
          iconBg = "bg-sky-100 text-sky-700 dark:bg-sky-900/50 dark:text-sky-300";
          break;
        default:
          return;
      }

      const subtitle = [event.actorName, event.title].filter(Boolean).join(" · ");

      toast.custom(
        (toastObj) => (
          <div
            className={`pointer-events-auto flex w-full max-w-sm items-start gap-3 rounded-2xl border border-slate-200/90 bg-white p-3.5 shadow-xl transition dark:border-slate-700 dark:bg-slate-900 ${
              toastObj.visible ? "opacity-100" : "opacity-0"
            }`}
          >
            <button
              type="button"
              onClick={() => {
                toast.dismiss(toastObj.id);
                navigate(targetPath);
              }}
              className="flex min-w-0 flex-1 items-start gap-3 text-left"
            >
              <span className={`mt-0.5 grid h-9 w-9 shrink-0 place-items-center rounded-xl ${iconBg}`}>
                {iconEl}
              </span>
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-semibold text-slate-900 dark:text-white">{heading}</p>
                {subtitle && <p className="mt-0.5 line-clamp-2 text-xs text-slate-600 dark:text-slate-300">{subtitle}</p>}
              </div>
            </button>
            <button
              type="button"
              onClick={() => toast.dismiss(toastObj.id)}
              aria-label={tr("common.close")}
              className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-600 dark:hover:bg-slate-800 dark:hover:text-slate-200"
            >
              <X size={15} />
            </button>
          </div>
        ),
        { duration: 5000 }
      );
    };

    s.on("connect", onConnect);
    s.on("disconnect", onDisconnect);
    s.on("admin:event", onAdminEvent);
    setSocket(s);

    return () => {
      s.off("connect", onConnect);
      s.off("disconnect", onDisconnect);
      s.off("admin:event", onAdminEvent);
      s.disconnect();
      setSocket(null);
      setConnected(false);
    };
  }, [admin?.id, navigate]);

  return (
    <AdminSocketContext.Provider value={{ socket, connected }}>
      {children}
    </AdminSocketContext.Provider>
  );
}

export function useAdminSocketConnected() {
  return useContext(AdminSocketContext).connected;
}

/**
 * Subscribe to real-time admin panel events for the given scopes (or "all").
 * Automatically invokes `onRefresh` whenever a matching event arrives or the socket reconnects.
 */
export function useAdminLiveRefresh(
  scopes: (AdminLiveEventScope | "all")[],
  onRefresh: (event?: AdminLiveEvent) => void
) {
  const { socket } = useContext(AdminSocketContext);
  const cbRef = useRef(onRefresh);
  cbRef.current = onRefresh;
  const scopeKey = scopes.join(",");

  useEffect(() => {
    if (!socket) return;
    const allowed = new Set(scopeKey.split(","));
    let hasConnectedOnce = socket.connected;

    const onEvent = (event: AdminLiveEvent) => {
      if (allowed.has("all") || allowed.has(event.scope)) {
        cbRef.current(event);
      }
    };

    const onConnect = () => {
      if (hasConnectedOnce) {
        cbRef.current(undefined);
      }
      hasConnectedOnce = true;
    };

    socket.on("admin:event", onEvent);
    socket.on("connect", onConnect);
    return () => {
      socket.off("admin:event", onEvent);
      socket.off("connect", onConnect);
    };
  }, [socket, scopeKey]);
}
