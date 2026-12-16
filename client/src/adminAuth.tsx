import { createContext, ReactNode, useContext, useEffect, useState } from "react";
import { Navigate, useLocation } from "react-router-dom";
import toast from "react-hot-toast";
import { AdminAccount } from "./types";
import { ADMIN_TOKEN_KEY, ADMIN_USER_KEY } from "./adminApi";
import { useT } from "./i18n";

interface AdminAuthValue {
  admin: AdminAccount | null;
  signInAdmin: (token: string, admin: AdminAccount) => void;
  signOutAdmin: () => void;
}

const AdminAuthContext = createContext<AdminAuthValue>(null!);

function readStoredAdmin(): AdminAccount | null {
  try {
    return localStorage.getItem(ADMIN_TOKEN_KEY)
      ? JSON.parse(localStorage.getItem(ADMIN_USER_KEY) || "null")
      : null;
  } catch {
    return null;
  }
}

export function AdminAuthProvider({ children }: { children: ReactNode }) {
  const [admin, setAdmin] = useState<AdminAccount | null>(readStoredAdmin);
  const t = useT();

  useEffect(() => {
    const onExpired = () => {
      setAdmin(null);
      toast(t("admin.sessionExpired"), { icon: "🔒" });
    };
    window.addEventListener("admin:expired", onExpired);
    return () => window.removeEventListener("admin:expired", onExpired);
  }, [t]);

  const value: AdminAuthValue = {
    admin,
    signInAdmin: (token, a) => {
      localStorage.setItem(ADMIN_TOKEN_KEY, token);
      localStorage.setItem(ADMIN_USER_KEY, JSON.stringify(a));
      setAdmin(a);
    },
    signOutAdmin: () => {
      localStorage.removeItem(ADMIN_TOKEN_KEY);
      localStorage.removeItem(ADMIN_USER_KEY);
      setAdmin(null);
    },
  };

  return <AdminAuthContext.Provider value={value}>{children}</AdminAuthContext.Provider>;
}

export const useAdminAuth = () => useContext(AdminAuthContext);

export function RequireAdmin({ children }: { children: ReactNode }) {
  const { admin } = useAdminAuth();
  const location = useLocation();
  if (!admin) {
    return <Navigate to="/admin/login" replace state={{ from: location.pathname + location.search }} />;
  }
  return <>{children}</>;
}
