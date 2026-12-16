import { useCallback, useEffect, useState } from "react";
import { Link, useLocation, useSearchParams } from "react-router-dom";
import { ArrowLeft, Home, MessageCircle } from "lucide-react";
import { api } from "../api";
import { convKey, useSocket, useUnreadMessages } from "../socket";
import { useT, formatRelative } from "../i18n";
import { Conversation, Listing } from "../types";
import ChatBox from "../components/ChatBox";
import { EmptyState, PageLoader } from "../components/ui";

interface DirectChatState {
  otherUserName?: string;
  listingTitle?: string;
}

export default function Messages() {
  const t = useT();
  const socket = useSocket();
  const { unreadByConv, markConvRead } = useUnreadMessages();
  const location = useLocation();
  const navState = (location.state as DirectChatState | null) ?? null;
  const [params, setParams] = useSearchParams();
  const [convs, setConvs] = useState<Conversation[] | null>(null);
  const [fallbackMeta, setFallbackMeta] = useState<{ listingTitle?: string; listingPhoto?: string; otherUserName?: string } | null>(null);

  const load = useCallback(() => {
    api<Conversation[]>("/messages/conversations/list")
      .then(setConvs)
      .catch(() => setConvs([]));
  }, []);

  useEffect(load, [load]);
  useEffect(() => {
    if (!socket) return;
    const onBanStatusChanged = (payload: { userId?: number; isBanned?: boolean }) => {
      if (!payload?.userId) return;
      setConvs((prev) =>
        prev
          ? prev.map((c) =>
              c.otherUser.id === payload.userId
                ? { ...c, otherUser: { ...c.otherUser, isBanned: Boolean(payload.isBanned) } }
                : c
            )
          : prev
      );
    };
    socket.on("new_message", load);
    socket.on("user_ban_status_changed", onBanStatusChanged);
    return () => {
      socket.off("new_message", load);
      socket.off("user_ban_status_changed", onBanStatusChanged);
    };
  }, [socket, load]);

  // The open conversation is kept in the URL (?l=listingId&u=userId).
  const rawListingId = params.get("l");
  const rawUserId = params.get("u");
  const parsedListingId = rawListingId !== null && /^\d+$/.test(rawListingId) ? Number(rawListingId) : null;
  const parsedUserId = rawUserId !== null && /^\d+$/.test(rawUserId) && Number(rawUserId) > 0 ? Number(rawUserId) : null;

  const existingActive =
    parsedListingId !== null && parsedUserId !== null
      ? convs?.find((c) => c.listingId === parsedListingId && c.otherUser.id === parsedUserId)
      : undefined;

  useEffect(() => {
    setFallbackMeta(null);
    if (existingActive || parsedListingId === null || parsedListingId <= 0 || parsedUserId === null) return;
    if (navState?.listingTitle && navState?.otherUserName) return;
    let cancelled = false;
    api<Listing>(`/listings/${parsedListingId}`)
      .then((listing) => {
        if (cancelled) return;
        setFallbackMeta({
          listingTitle: listing.title,
          listingPhoto: listing.photos?.[0],
          otherUserName: listing.owner?.id === parsedUserId ? listing.owner.name : undefined,
        });
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [existingActive, parsedListingId, parsedUserId, navState?.listingTitle, navState?.otherUserName]);

  if (convs === null) return <PageLoader />;

  const syntheticActive: Conversation | undefined =
    !existingActive && parsedListingId !== null && parsedUserId !== null
      ? {
          listingId: parsedListingId,
          listingTitle: navState?.listingTitle ?? fallbackMeta?.listingTitle ?? (parsedListingId ? `#${parsedListingId}` : t("messages.general")),
          listingPhoto: fallbackMeta?.listingPhoto,
          otherUser: {
            id: parsedUserId,
            name: navState?.otherUserName ?? fallbackMeta?.otherUserName ?? `#${parsedUserId}`,
          },
          lastMessage: "",
          date: new Date().toISOString(),
        }
      : undefined;

  const active = existingActive ?? syntheticActive;
  const sidebarConvs = syntheticActive ? [syntheticActive, ...convs] : convs;

  return (
    <div className="page py-6">
      <h1 className="mb-5 text-2xl font-bold tracking-tight text-slate-900 dark:text-white">{t("nav.messages")}</h1>
      {sidebarConvs.length === 0 ? (
        <EmptyState
          icon={<MessageCircle size={22} />}
          title={t("messages.empty")}
          text={t("messages.emptyText")}
          action={
            <Link to="/search" className="btn-primary">
              {t("nav.search")}
            </Link>
          }
        />
      ) : (
        <div className="card grid h-[calc(100vh-12rem)] min-h-[480px] overflow-hidden md:grid-cols-[320px_minmax(0,1fr)]">
          <aside className={`min-h-0 overflow-y-auto border-r border-slate-200 dark:border-slate-800 ${active ? "hidden md:block" : ""}`}>
            {sidebarConvs.map((c) => {
              const selected = active?.listingId === c.listingId && active?.otherUser.id === c.otherUser.id;
              const unread = unreadByConv[convKey(c.listingId, c.otherUser.id)] ?? 0;
              return (
                <button
                  key={`${c.listingId}_${c.otherUser.id}`}
                  onClick={() => {
                    markConvRead(c.listingId, c.otherUser.id);
                    setParams({ l: String(c.listingId), u: String(c.otherUser.id) });
                  }}
                  className={`flex w-full gap-3 border-b border-slate-100 dark:border-slate-800 p-3.5 text-left transition ${selected ? "bg-brand-50 dark:bg-brand-900/40" : "hover:bg-slate-50 dark:hover:bg-slate-800"}`}
                >
                  <div className="h-12 w-12 shrink-0 overflow-hidden rounded-xl bg-slate-100 dark:bg-slate-800">
                    {c.listingPhoto ? (
                      <img src={c.listingPhoto} alt="" className="h-full w-full object-cover" />
                    ) : (
                      <div className="grid h-full place-items-center text-slate-400">
                        <Home size={18} />
                      </div>
                    )}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-baseline justify-between gap-2">
                      <div className="flex min-w-0 items-center gap-1.5">
                        <span className="truncate font-semibold text-slate-900 dark:text-white">{c.otherUser.name}</span>
                        {c.otherUser.isBanned && (
                          <span className="shrink-0 rounded-full bg-red-100 px-1.5 py-0.5 text-[10px] font-semibold text-red-700 dark:bg-red-950/70 dark:text-red-300">
                            {t("messages.suspendedBadge")}
                          </span>
                        )}
                      </div>
                      <div className="flex shrink-0 items-center gap-1.5">
                        {unread > 0 && (
                          <span className="inline-flex min-w-[18px] items-center justify-center rounded-full bg-red-600 px-1.5 py-0.5 text-[10px] font-bold leading-none text-white">
                            {unread > 99 ? "99+" : unread}
                          </span>
                        )}
                        {c.lastMessage && <span className="text-[11px] text-slate-400">{formatRelative(c.date, t.lang)}</span>}
                      </div>
                    </div>
                    <p className="truncate text-xs font-medium text-brand-700 dark:text-brand-300">{c.listingId ? c.listingTitle : t("messages.general")}</p>
                    {c.lastMessage && <p className="truncate text-sm text-slate-500 dark:text-slate-400">{c.lastMessage}</p>}
                  </div>
                </button>
              );
            })}
          </aside>

          {active ? (
            <section className="flex min-h-0 flex-col">
              <header className="flex items-center gap-3 border-b border-slate-200 dark:border-slate-800 px-4 py-3">
                <button onClick={() => setParams({})} className="rounded-lg p-1.5 text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 md:hidden" aria-label={t("common.back")}>
                  <ArrowLeft size={18} />
                </button>
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <p className="truncate font-semibold text-slate-900 dark:text-white">{active.otherUser.name}</p>
                    {active.otherUser.isBanned && (
                      <span className="shrink-0 rounded-full bg-red-100 px-2 py-0.5 text-[11px] font-semibold text-red-700 dark:bg-red-950/70 dark:text-red-300">
                        {t("messages.suspendedBadge")}
                      </span>
                    )}
                  </div>
                  {active.listingId ? (
                    <Link to={`/listings/${active.listingId}`} className="truncate text-xs text-brand-700 dark:text-brand-300 hover:underline">
                      {active.listingTitle}
                    </Link>
                  ) : (
                    <p className="text-xs text-slate-500 dark:text-slate-400">{t("messages.general")}</p>
                  )}
                </div>
              </header>
              <ChatBox
                key={`${active.listingId}_${active.otherUser.id}`}
                listingId={active.listingId}
                otherUserId={active.otherUser.id}
                initialOtherUserBanned={Boolean(active.otherUser.isBanned)}
                onSent={load}
                className="flex-1"
              />
            </section>
          ) : (
            <div className="hidden place-items-center text-center text-slate-500 dark:text-slate-400 md:grid">
              <div>
                <MessageCircle size={36} className="mx-auto mb-3 text-slate-300" />
                <p className="text-sm">{t("messages.select")}</p>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
