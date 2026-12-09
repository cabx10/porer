import { FormEvent, useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { ArrowLeft, Eye, EyeOff, KeyRound, Mail, RefreshCw } from "lucide-react";
import toast from "react-hot-toast";
import { api, ApiError } from "../api";
import { useT } from "../i18n";
import { isValidEmail, isValidPassword } from "../lib/validate";
import { Field, Spinner } from "../components/ui";
import PasswordRules from "../components/PasswordRules";

interface ForgotResponse {
  resetId: string;
  emailMasked: string;
  expiresInSeconds: number;
  resendCooldownSeconds: number;
}

const cleanOtp = (v: string) => v.replace(/\D/g, "").slice(0, 6);

export default function ForgotPassword() {
  const t = useT();
  const navigate = useNavigate();

  const [email, setEmail] = useState("");
  const [reset, setReset] = useState<ForgotResponse | null>(null);
  const [code, setCode] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [errors, setErrors] = useState<{ email?: string; code?: string; password?: string }>({});
  const [busy, setBusy] = useState(false);
  const [cooldown, setCooldown] = useState(0);

  useEffect(() => {
    if (cooldown <= 0) return;
    const id = setTimeout(() => setCooldown((s) => s - 1), 1000);
    return () => clearTimeout(id);
  }, [cooldown]);

  /** Shows rate-limit / cooldown errors; returns true when handled. */
  const handleLimitError = (e: ApiError) => {
    const retry = Number(e.data?.retryAfterSeconds) || 0;
    if (e.code === "RATE_LIMIT_EXCEEDED") {
      toast.error(t("auth.otp.err.rateLimit", { m: Math.max(1, Math.ceil(retry / 60)) }));
      return true;
    }
    if (e.code === "RESEND_COOLDOWN") {
      setCooldown(retry);
      toast.error(t("auth.otp.err.cooldown", { s: retry }));
      return true;
    }
    return false;
  };

  const requestCode = async () => {
    const res = await api<ForgotResponse>("/auth/password/forgot", { method: "POST", body: { email: email.trim() } });
    setReset(res);
    setCode("");
    setCooldown(res.resendCooldownSeconds);
  };

  const submitEmail = async (e: FormEvent) => {
    e.preventDefault();
    if (!isValidEmail(email)) {
      setErrors({ email: t("auth.err.email") });
      return;
    }
    setBusy(true);
    try {
      await requestCode();
    } catch (err) {
      if (err instanceof ApiError) {
        if (err.code === "INVALID_EMAIL") {
          setErrors({ email: t("auth.err.email") });
          return;
        }
        if (handleLimitError(err)) return;
      }
      toast.error((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const resend = async () => {
    setBusy(true);
    try {
      await requestCode();
      toast.success(t("forgot.resent"));
    } catch (err) {
      if (err instanceof ApiError && handleLimitError(err)) return;
      toast.error((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const submitReset = async (e: FormEvent) => {
    e.preventDefault();
    const err: typeof errors = {};
    if (code.length !== 6) err.code = t("auth.otp.err.sixDigits");
    if (!isValidPassword(password)) err.password = t("auth.err.password");
    setErrors(err);
    if (Object.keys(err).length || !reset) return;

    setBusy(true);
    try {
      await api("/auth/password/reset", {
        method: "POST",
        body: { resetId: reset.resetId, code, newPassword: password },
      });
      toast.success(t("forgot.success"));
      navigate("/login", { replace: true });
    } catch (e) {
      if (e instanceof ApiError) {
        if (e.code === "INVALID_CODE") {
          const n = e.data?.remainingAttempts;
          setErrors({
            code: typeof n === "number" ? t("auth.otp.err.wrongRemaining", { n }) : t("auth.otp.err.wrong"),
          });
          return;
        }
        if (e.code === "CODE_EXPIRED") {
          setErrors({ code: t("auth.otp.err.codeExpired") });
          return;
        }
        if (e.code === "CODE_LOCKED") {
          setErrors({ code: t("auth.otp.err.maxAttempts") });
          return;
        }
        if (e.code === "INVALID_PASSWORD") {
          setErrors({ password: t("auth.err.password") });
          return;
        }
      }
      toast.error((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="page grid min-h-[calc(100vh-10rem)] place-items-center py-10">
      <div className="w-full max-w-md">
        <div className="mb-6 text-center">
          <span className="mx-auto mb-4 grid h-12 w-12 place-items-center rounded-2xl bg-brand-700 text-white shadow">
            <KeyRound size={24} />
          </span>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-white">{t("forgot.title")}</h1>
          <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
            {reset ? t("forgot.codeSubtitle") : t("forgot.subtitle")}
          </p>
        </div>

        {!reset ? (
          <form onSubmit={submitEmail} noValidate className="card space-y-4 p-6">
            <Field label={t("auth.email")} error={errors.email}>
              <input
                className={`input ${errors.email ? "input-error" : ""}`}
                type="email"
                autoComplete="email"
                placeholder={t("auth.emailPlaceholder")}
                value={email}
                onChange={(e) => {
                  setEmail(e.target.value);
                  if (errors.email) setErrors({});
                }}
              />
            </Field>
            <button className="btn-primary w-full py-3" disabled={busy}>
              {busy && <Spinner className="h-4 w-4" />}
              {t("forgot.sendCode")}
            </button>
          </form>
        ) : (
          <form onSubmit={submitReset} noValidate className="card space-y-5 p-6">
            <button
              type="button"
              onClick={() => {
                setReset(null);
                setErrors({});
              }}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-500 hover:text-brand-700 dark:text-slate-400 dark:hover:text-brand-300"
            >
              <ArrowLeft size={14} /> {t("forgot.changeEmail")}
            </button>

            <div className="space-y-2 rounded-xl border border-slate-200/80 bg-slate-50/70 p-3.5 dark:border-slate-800 dark:bg-slate-800/40">
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 text-sm font-semibold text-slate-800 dark:text-slate-100">
                  <Mail size={15} className="text-brand-600 dark:text-brand-400" />
                  {t("forgot.codeLabel")}
                </span>
                <button
                  type="button"
                  onClick={resend}
                  disabled={cooldown > 0 || busy}
                  className="inline-flex items-center gap-1 text-xs font-semibold text-brand-700 hover:underline disabled:cursor-not-allowed disabled:opacity-50 dark:text-brand-300"
                >
                  <RefreshCw size={12} />
                  {cooldown > 0 ? t("auth.otp.resendWait", { s: cooldown }) : t("auth.otp.resend")}
                </button>
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {t("forgot.sentTo", { target: reset.emailMasked })}
              </p>
              <Field error={errors.code}>
                <input
                  className={`input text-center font-mono text-lg tracking-[0.4em] ${errors.code ? "input-error" : ""}`}
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  maxLength={6}
                  placeholder="000000"
                  value={code}
                  onChange={(e) => {
                    setCode(cleanOtp(e.target.value));
                    if (errors.code) setErrors({ ...errors, code: undefined });
                  }}
                />
              </Field>
            </div>

            <Field label={t("forgot.newPassword")} error={errors.password}>
              <div className="relative">
                <input
                  className={`input pr-10 ${errors.password ? "input-error" : ""}`}
                  type={showPassword ? "text" : "password"}
                  autoComplete="new-password"
                  maxLength={24}
                  value={password}
                  onChange={(e) => {
                    setPassword(e.target.value);
                    if (errors.password) setErrors({ ...errors, password: undefined });
                  }}
                />
                <button
                  type="button"
                  onClick={() => setShowPassword(!showPassword)}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                  aria-label={t("auth.togglePassword")}
                >
                  {showPassword ? <EyeOff size={18} /> : <Eye size={18} />}
                </button>
              </div>
              <PasswordRules password={password} />
            </Field>

            <button className="btn-primary w-full py-3" disabled={busy || code.length !== 6}>
              {busy && <Spinner className="h-4 w-4" />}
              {t("forgot.submit")}
            </button>
          </form>
        )}

        <p className="mt-5 text-center text-sm text-slate-600 dark:text-slate-300">
          <Link to="/login" className="font-semibold text-brand-700 hover:underline dark:text-brand-300">
            {t("forgot.backToLogin")}
          </Link>
        </p>
      </div>
    </div>
  );
}
