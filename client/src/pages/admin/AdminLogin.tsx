import { FormEvent, useState } from "react";
import { Link, Navigate, useLocation, useNavigate } from "react-router-dom";
import { ArrowLeft, Eye, EyeOff, Lock, ShieldCheck } from "lucide-react";
import toast from "react-hot-toast";
import { adminApi } from "../../adminApi";
import { useAdminAuth } from "../../adminAuth";
import { useT } from "../../i18n";
import { AdminAccount } from "../../types";
import LangSwitch from "../../components/LangSwitch";
import { Field, Spinner } from "../../components/ui";

export default function AdminLogin() {
  const t = useT();
  const { admin, signInAdmin } = useAdminAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const from = (location.state as { from?: string } | null)?.from || "/admin";

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPw, setShowPw] = useState(false);
  const [busy, setBusy] = useState(false);

  if (admin) return <Navigate to={from} replace />;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!email.trim() || !password) {
      toast.error(t("admin.login.required"));
      return;
    }
    setBusy(true);
    try {
      const res = await adminApi<{ token: string; admin: AdminAccount }>("/login", {
        method: "POST",
        body: { email: email.trim(), password },
      });
      signInAdmin(res.token, res.admin);
      toast.success(t("admin.login.welcome", { name: res.admin.name }));
      navigate(from, { replace: true });
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="relative flex min-h-screen flex-col items-center justify-center bg-slate-950 px-4 py-10 text-slate-100">
      <div className="absolute right-4 top-4">
        <LangSwitch />
      </div>

      <div className="w-full max-w-md">
        <div className="mb-6 text-center">
          <div className="mx-auto mb-4 grid h-14 w-14 place-items-center rounded-2xl bg-brand-600 text-white shadow-lg shadow-brand-600/30">
            <ShieldCheck size={28} />
          </div>
          <h1 className="text-2xl font-bold tracking-tight text-white">{t("admin.login.title")}</h1>
          <p className="mt-1.5 text-sm text-slate-400">{t("admin.login.subtitle")}</p>
        </div>

        <form onSubmit={submit} className="space-y-4 rounded-2xl border border-slate-800 bg-slate-900 p-6 shadow-2xl">
          <Field label={t("admin.login.email")}>
            <input
              type="email"
              autoComplete="username"
              className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3.5 py-2.5 text-sm text-white placeholder:text-slate-500 focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-500/20"
              placeholder="admin@example.com"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
            />
          </Field>

          <Field label={t("admin.login.password")}>
            <div className="relative">
              <input
                type={showPw ? "text" : "password"}
                autoComplete="current-password"
                className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3.5 py-2.5 pr-10 text-sm text-white placeholder:text-slate-500 focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-500/20"
                placeholder="••••••••"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
              />
              <button
                type="button"
                onClick={() => setShowPw(!showPw)}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-200"
              >
                {showPw ? <EyeOff size={17} /> : <Eye size={17} />}
              </button>
            </div>
          </Field>

          <button type="submit" disabled={busy} className="btn-primary w-full py-3">
            {busy ? <Spinner className="h-4 w-4" /> : <Lock size={16} />}
            {t("admin.login.submit")}
          </button>
        </form>

        <div className="mt-5 flex items-center justify-center">
          <Link to="/" className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-400 hover:text-white">
            <ArrowLeft size={14} /> {t("admin.login.backToSite")}
          </Link>
        </div>
      </div>
    </div>
  );
}
