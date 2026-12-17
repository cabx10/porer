import { useEffect, useRef, useState } from "react";
import { Link, NavLink, Outlet, useLocation, useNavigate } from "react-router-dom";
import { ChevronDown, LayoutDashboard, LifeBuoy, LogOut, MessageCircle, Plus, Search, UserRound } from "lucide-react";
import Logo from "./Logo";
import LangSwitch from "./LangSwitch";
import { useAuth } from "../auth";
import { useT } from "../i18n";
import { useUnreadMessages } from "../socket";
import { ThemeToggle } from "../theme";

function UnreadBadge({ count }: { count: number }) {
  if (count <= 0) return null;
  return (
    <span className="inline-flex min-w-[18px] items-center justify-center rounded-full bg-red-600 px-1.5 py-0.5 text-[11px] font-bold leading-none text-white">
      {count > 99 ? "99+" : count}
    </span>
  );
}

function UserMenu() {
  const t = useT();
  const { user, signOut } = useAuth();
  const { unreadCount } = useUnreadMessages();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const location = useLocation();

  useEffect(() => setOpen(false), [location.pathname]);
  useEffect(() => {
    if (!open) return;
    const onClick = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
    document.addEventListener("mousedown", onClick);
    return () => document.removeEventListener("mousedown", onClick);
  }, [open]);

  if (!user) return null;
  const item = "flex items-center gap-2.5 px-4 py-2.5 text-sm text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800";
  return (
    <div className="relative" ref={ref}>
      <button
        onClick={() => setOpen(!open)}
        aria-label={user.name}
        className="relative flex shrink-0 items-center gap-2 rounded-full p-0.5 transition hover:bg-slate-100 dark:hover:bg-slate-800 sm:py-1 sm:pl-1 sm:pr-2"
      >
        <span className="relative grid h-8 w-8 shrink-0 place-items-center rounded-full bg-brand-100 dark:bg-brand-900/60 text-sm font-bold text-brand-800 dark:text-brand-200">
          {user.name.charAt(0).toLocaleUpperCase("tr")}
          {unreadCount > 0 && (
            <span className="absolute -right-0.5 -top-0.5 h-2.5 w-2.5 rounded-full bg-red-600 ring-2 ring-white dark:ring-slate-900 lg:hidden" />
          )}
        </span>
        <span className="hidden max-w-[120px] truncate text-sm font-medium text-slate-700 dark:text-slate-200 xl:block">{user.name}</span>
        <ChevronDown size={16} className="hidden shrink-0 text-slate-400 sm:block" />
      </button>
      {open && (
        <div className="card absolute right-0 top-full z-40 mt-2 w-56 overflow-hidden py-1">
          <div className="border-b border-slate-100 dark:border-slate-800 px-4 py-2.5">
            <p className="truncate text-sm font-semibold text-slate-900 dark:text-white">{user.name}</p>
            <p className="truncate text-xs text-slate-500 dark:text-slate-400">{user.email}</p>
          </div>
          <Link to="/dashboard" className={item}>
            <LayoutDashboard size={16} /> {t("nav.dashboard")}
          </Link>
          <Link to="/messages" className={`${item} justify-between`}>
            <span className="flex items-center gap-2.5">
              <MessageCircle size={16} /> {t("nav.messages")}
            </span>
            <UnreadBadge count={unreadCount} />
          </Link>
          <Link to="/support" className={item}>
            <LifeBuoy size={16} /> {t("nav.support")}
          </Link>
          <Link to="/profile" className={item}>
            <UserRound size={16} /> {t("nav.profile")}
          </Link>
          <button
            onClick={() => {
              signOut();
              navigate("/");
            }}
            className={`${item} w-full border-t border-slate-100 dark:border-slate-800 text-red-600 hover:bg-red-50`}
          >
            <LogOut size={16} /> {t("nav.logout")}
          </button>
        </div>
      )}
    </div>
  );
}

export default function Layout() {
  const t = useT();
  const { user } = useAuth();
  const { unreadCount } = useUnreadMessages();
  const searchNavLink = ({ isActive }: { isActive: boolean }) =>
    `hidden shrink-0 whitespace-nowrap items-center gap-1.5 rounded-lg px-2.5 py-2 text-sm font-medium transition sm:inline-flex xl:px-3 ${
      isActive ? "text-brand-800 dark:text-brand-200" : "text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white"
    }`;
  const desktopNavLink = ({ isActive }: { isActive: boolean }) =>
    `hidden shrink-0 whitespace-nowrap items-center gap-1.5 rounded-lg px-2.5 py-2 text-sm font-medium transition lg:inline-flex xl:px-3 ${
      isActive ? "text-brand-800 dark:text-brand-200" : "text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white"
    }`;

  return (
    <div className="flex min-h-screen flex-col">
      <header className="sticky top-0 z-30 border-b border-slate-200/80 dark:border-slate-800 bg-white/90 dark:bg-slate-900/90 backdrop-blur">
        <div className="page flex h-16 items-center gap-1.5 sm:gap-2 xl:gap-3">
          <Link to="/" className="mr-auto shrink-0" aria-label="Mavi Site">
            <Logo taglineBreakpoint="md" />
          </Link>

          <NavLink to="/search" className={searchNavLink}>
            <Search size={16} className="shrink-0" /> {t("nav.search")}
          </NavLink>
          {user && (
            <>
              <NavLink to="/messages" className={desktopNavLink}>
                <MessageCircle size={16} className="shrink-0" /> {t("nav.messages")}
                <UnreadBadge count={unreadCount} />
              </NavLink>
              <NavLink to="/support" className={desktopNavLink}>
                <LifeBuoy size={16} className="shrink-0" /> {t("nav.support")}
              </NavLink>
            </>
          )}
          <ThemeToggle />
          <LangSwitch />
          {user ? (
            <>
              <Link
                to="/listings/new"
                className="btn-primary h-9 w-9 shrink-0 whitespace-nowrap p-0 md:h-auto md:w-auto md:px-3.5 md:py-2.5"
                aria-label={t("nav.newListing")}
                title={t("nav.newListing")}
              >
                <Plus size={18} className="shrink-0" />
                <span className="hidden md:inline">{t("nav.newListing")}</span>
              </Link>
              <UserMenu />
            </>
          ) : (
            <>
              <Link to="/listings/new" className="btn-ghost hidden shrink-0 whitespace-nowrap lg:inline-flex">
                <Plus size={16} className="shrink-0" /> {t("nav.newListing")}
              </Link>
              <Link to="/login" className="btn-secondary hidden shrink-0 whitespace-nowrap px-3.5 py-2 sm:inline-flex">
                {t("nav.login")}
              </Link>
              <Link to="/register" className="btn-primary shrink-0 whitespace-nowrap px-3 py-2 sm:px-3.5">
                {t("nav.register")}
              </Link>
            </>
          )}
        </div>
      </header>

      <main className="flex-1">
        <Outlet />
      </main>

      <footer className="bg-brand-950 text-brand-100">
        <div className="page grid gap-10 py-14 sm:grid-cols-2 lg:grid-cols-4">
          <div className="lg:col-span-2">
            <Logo onDark />
            <p className="mt-4 max-w-sm text-sm leading-relaxed text-brand-200">{t("footer.about")}</p>
          </div>
          <div>
            <h4 className="text-sm font-semibold text-white">{t("footer.explore")}</h4>
            <ul className="mt-4 space-y-2.5 text-sm">
              <li>
                <Link to="/search?type=HOME" className="hover:text-white">
                  {t("footer.homes")}
                </Link>
              </li>
              <li>
                <Link to="/search?type=OFFICE" className="hover:text-white">
                  {t("footer.offices")}
                </Link>
              </li>
              <li>
                <Link to="/search?view=map" className="hover:text-white">
                  {t("footer.mapSearch")}
                </Link>
              </li>
            </ul>
          </div>
          <div>
            <h4 className="text-sm font-semibold text-white">{t("footer.owners")}</h4>
            <ul className="mt-4 space-y-2.5 text-sm">
              <li>
                <Link to="/listings/new" className="hover:text-white">
                  {t("nav.newListing")}
                </Link>
              </li>
              <li>
                <Link to="/dashboard" className="hover:text-white">
                  {t("nav.dashboard")}
                </Link>
              </li>
              <li>
                <Link to="/messages" className="hover:text-white">
                  {t("nav.messages")}
                </Link>
              </li>
              <li>
                <Link to="/support" className="hover:text-white">
                  {t("footer.support")}
                </Link>
              </li>
            </ul>
          </div>
        </div>
        <div className="border-t border-white/10">
          <div className="page flex flex-col items-center justify-between gap-2 py-5 text-xs text-brand-300 sm:flex-row">
            <span>© 2026 Mavi Site</span>
            <span>{t("footer.tagline")}</span>
          </div>
        </div>
      </footer>
    </div>
  );
}
