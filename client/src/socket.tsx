import { createContext, ReactNode, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { io, Socket } from "socket.io-client";
import toast from "react-hot-toast";
import { MessageCircle, X } from "lucide-react";
import { useAuth } from "./auth";
import { useT } from "./i18n";
import { BanModalPayload, Message, UserWarning } from "./types";

const SocketContext = createContext<Socket | null>(null);

interface UnreadContextValue {
  unreadCount: number;
  unreadByConv: Record<string, number>;
  markConvRead: (listingId: number, otherUserId: number) => void;
}

const UnreadContext = createContext<UnreadContextValue>({
  unreadCount: 0,
  unreadByConv: {},
  markConvRead: () => {},
});

export const convKey = (listingId: number, otherUserId: number) => `${listingId}_${otherUserId}`;

function playNotificationTone() {
  try {
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = "sine";
    osc.frequency.setValueAtTime(660, now);
    osc.frequency.exponentialRampToValueAtTime(880, now + 0.08);
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(0.06, now + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.18);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.19);
    osc.onended = () => ctx.close().catch(() => {});
  } catch {
    // Browser autoplay policy or AudioContext unavailable — ignore silently
  }
}

// One shared connection for the signed-in user; pages subscribe to its events.
export function SocketProvider({ children }: { children: ReactNode }) {
  const { user, showBanModal, pushWarning } = useAuth();
  const [socket, setSocket] = useState<Socket | null>(null);
  const [unreadByConv, setUnreadByConv] = useState<Record<string, number>>({});
  const baseTitleRef = useRef<string | null>(null);

  useEffect(() => {
    setUnreadByConv({});
    if (!user) return;
    const token = localStorage.getItem("token");
    if (!token) return;
    // Authenticate the WebSocket handshake with the JWT; the server binds the socket to the user's own room.
    const s = io({ auth: { token } });

    s.on("account_banned", (payload: BanModalPayload) => {
      if (payload?.ban) {
        showBanModal(payload);
      }
      s.disconnect();
    });

    s.on("account_warning", (warning: UserWarning) => {
      if (warning?.id) {
        pushWarning(warning);
      }
    });

    setSocket(s);
    return () => {
      s.disconnect();
      setSocket(null);
    };
  }, [user?.id, showBanModal, pushWarning]);

  const markConvRead = useCallback((listingId: number, otherUserId: number) => {
    const key = convKey(listingId, otherUserId);
    setUnreadByConv((prev) => {
      if (!prev[key]) return prev;
      const next = { ...prev };
      delete next[key];
      return next;
    });
  }, []);

  const incrementUnread = useCallback((listingId: number, otherUserId: number) => {
    const key = convKey(listingId, otherUserId);
    setUnreadByConv((prev) => ({ ...prev, [key]: (prev[key] ?? 0) + 1 }));
  }, []);

  const unreadCount = useMemo(
    () => Object.values(unreadByConv).reduce((sum, n) => sum + n, 0),
    [unreadByConv]
  );

  // Reflect unread count in browser tab title
  useEffect(() => {
    if (baseTitleRef.current === null) {
      baseTitleRef.current = document.title.replace(/^\(\d+\)\s*/, "");
    }
    const base = baseTitleRef.current;
    document.title = unreadCount > 0 ? `(${unreadCount}) ${base}` : base;
  }, [unreadCount]);

  const unreadValue = useMemo(
    () => ({ unreadCount, unreadByConv, markConvRead }),
    [unreadCount, unreadByConv, markConvRead]
  );

  return (
    <SocketContext.Provider value={socket}>
      <UnreadContext.Provider value={unreadValue}>
        <NewMessageNotifications socket={socket} onUnread={incrementUnread} markConvRead={markConvRead} />
        {children}
      </UnreadContext.Provider>
    </SocketContext.Provider>
  );
}

export const useSocket = () => useContext(SocketContext);
export const useUnreadMessages = () => useContext(UnreadContext);

function NewMessageNotifications({
  socket,
  onUnread,
  markConvRead,
}: {
  socket: Socket | null;
  onUnread: (listingId: number, otherUserId: number) => void;
  markConvRead: (listingId: number, otherUserId: number) => void;
}) {
  const location = useLocation();
  const navigate = useNavigate();
  const t = useT();

  // Clear unread badge when the user opens that exact conversation
  useEffect(() => {
    if (!location.pathname.startsWith("/messages")) return;
    const sp = new URLSearchParams(location.search);
    const l = sp.get("l");
    const u = sp.get("u");
    if (l !== null && u !== null && /^\d+$/.test(l) && /^\d+$/.test(u)) {
      markConvRead(Number(l), Number(u));
    }
  }, [location.pathname, location.search, markConvRead]);

  useEffect(() => {
    if (!socket) return;
    const onMessage = (m: Message) => {
      const msgListingId = m.listingId ?? 0;
      const sp = new URLSearchParams(location.search);
      const isViewingThisChat =
        location.pathname.startsWith("/messages") &&
        sp.get("l") === String(msgListingId) &&
        sp.get("u") === String(m.senderId) &&
        document.visibilityState === "visible";

      if (isViewingThisChat) return;

      onUnread(msgListingId, m.senderId);
      playNotificationTone();

      const senderName = m.sender?.name ?? t("nav.messages");
      const listingTitle = m.listing?.title;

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
                markConvRead(msgListingId, m.senderId);
                navigate(`/messages?l=${msgListingId}&u=${m.senderId}`, {
                  state: { otherUserName: m.sender?.name, listingTitle },
                });
              }}
              className="flex min-w-0 flex-1 items-start gap-3 text-left"
            >
              <span className="mt-0.5 grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-brand-100 text-brand-700 dark:bg-brand-900/60 dark:text-brand-300">
                <MessageCircle size={18} />
              </span>
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-semibold text-slate-900 dark:text-white">{senderName}</p>
                {listingTitle && <p className="truncate text-xs font-medium text-brand-700 dark:text-brand-300">{listingTitle}</p>}
                <p className="mt-0.5 line-clamp-2 text-xs text-slate-600 dark:text-slate-300">{m.content}</p>
              </div>
            </button>
            <button
              type="button"
              onClick={() => toast.dismiss(toastObj.id)}
              aria-label={t("common.close")}
              className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-600 dark:hover:bg-slate-800 dark:hover:text-slate-200"
            >
              <X size={15} />
            </button>
          </div>
        ),
        { duration: 5500 }
      );
    };

    socket.on("new_message", onMessage);
    return () => {
      socket.off("new_message", onMessage);
    };
  }, [socket, location.pathname, location.search, navigate, onUnread, markConvRead, t]);

  return null;
}
