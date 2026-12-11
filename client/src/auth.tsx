import { createContext, ReactNode, useCallback, useContext, useEffect, useState } from "react";
import { Navigate, useLocation } from "react-router-dom";
import toast from "react-hot-toast";
import { api } from "./api";
import { BanModalPayload, User, UserWarning } from "./types";
import { useT } from "./i18n";
import { BanModal, WarningModal } from "./components/SanctionModals";

interface AuthValue {
  user: User | null;
  signIn: (token: string, user: User) => void;
  updateUser: (user: User) => void;
  signOut: () => void;
  showBanModal: (payload: BanModalPayload) => void;
  pushWarning: (warning: UserWarning) => void;
}

const AuthContext = createContext<AuthValue>(null!);

function readStoredUser(): User | null {
  try {
    return localStorage.getItem("token") ? JSON.parse(localStorage.getItem("user") || "null") : null;
  } catch {
    return null;
  }
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(readStoredUser);
  const [banPayload, setBanPayload] = useState<BanModalPayload | null>(null);
  const [warnings, setWarnings] = useState<UserWarning[]>([]);
  const t = useT();

  const showBanModal = useCallback((payload: BanModalPayload) => {
    localStorage.removeItem("token");
    localStorage.removeItem("user");
    setUser(null);
    setWarnings([]);
    setBanPayload(payload);
  }, []);

  const pushWarning = useCallback((warning: UserWarning) => {
    setWarnings((prev) => (prev.some((w) => w.id === warning.id) ? prev : [warning, ...prev]));
  }, []);

  useEffect(() => {
    const onExpired = () => {
      setUser(null);
      setWarnings([]);
      toast(t("auth.sessionExpired"), { icon: "🔒" });
    };
    const onBanned = (ev: Event) => {
      const detail = (ev as CustomEvent<BanModalPayload>).detail;
      if (detail?.ban) {
        showBanModal(detail);
      }
    };
    window.addEventListener("auth:expired", onExpired);
    window.addEventListener("auth:banned", onBanned);
    return () => {
      window.removeEventListener("auth:expired", onExpired);
      window.removeEventListener("auth:banned", onBanned);
    };
  }, [t, showBanModal]);

  // Fetch unacknowledged warnings whenever a user is signed in
  useEffect(() => {
    if (!user) {
      setWarnings([]);
      return;
    }
    let cancelled = false;
    api<UserWarning[]>("/auth/warnings/unacknowledged")
      .then((list) => {
        if (!cancelled && Array.isArray(list)) setWarnings(list);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [user?.id]);

  const value: AuthValue = {
    user,
    signIn: (token, u) => {
      localStorage.setItem("token", token);
      localStorage.setItem("user", JSON.stringify(u));
      setBanPayload(null);
      setUser(u);
    },
    updateUser: (u) => {
      localStorage.setItem("user", JSON.stringify(u));
      setUser(u);
    },
    signOut: () => {
      localStorage.removeItem("token");
      localStorage.removeItem("user");
      setWarnings([]);
      setUser(null);
    },
    showBanModal,
    pushWarning,
  };

  return (
    <AuthContext.Provider value={value}>
      {children}
      <BanModal payload={banPayload} onClose={() => setBanPayload(null)} />
      <WarningModal
        warning={warnings[0] ?? null}
        remainingCount={warnings.length}
        onAcknowledged={(id) => setWarnings((prev) => prev.filter((w) => w.id !== id))}
      />
    </AuthContext.Provider>
  );
}

export const useAuth = () => useContext(AuthContext);

export function RequireAuth({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  const location = useLocation();
  if (!user) return <Navigate to="/login" replace state={{ from: location.pathname + location.search }} />;
  return <>{children}</>;
}
