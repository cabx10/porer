import { FormEvent, useEffect, useState } from "react";
import { Link, Navigate, useLocation, useNavigate } from "react-router-dom";
import { ArrowLeft, Check, Circle, Eye, EyeOff, Mail, RefreshCw, ShieldCheck, Smartphone } from "lucide-react";
import { LogoMark } from "../components/Logo";
import toast from "react-hot-toast";
import { api, ApiError } from "../api";
import { useAuth } from "../auth";
import { useT } from "../i18n";
import { User } from "../types";
import { checkPasswordRules, isValidEmail, isValidPassword, isValidPhone, TR_PHONE_PREFIX } from "../lib/validate";
import { Field, Spinner, TrPhoneInput } from "../components/ui";

type Mode = "login" | "register";
type Errors = Partial<Record<"name" | "email" | "password" | "phone", string>>;
type OtpErrors = Partial<Record<"emailCode" | "smsCode", string>>;

interface VerificationSession {
  verificationId: string;
  emailMasked: string;
  phoneMasked: string;
}

interface StartRegisterResponse extends VerificationSession {
  expiresInSeconds: number;
  resendCooldownSeconds: number;
}

interface ResendResponse {
  ok: boolean;
  channel: "EMAIL" | "SMS";
  expiresInSeconds: number;
  resendCooldownSeconds: number;
}

const cleanOtp = (raw: string) => raw.replace(/\D/g, "").slice(0, 6);

export default function Auth({ mode }: { mode: Mode }) {
  const t = useT();
  const { user, signIn } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const from = (location.state as { from?: string } | null)?.from || "/dashboard";

  const [f, setF] = useState({ name: "", email: "", password: "", phone: TR_PHONE_PREFIX });
  const [errors, setErrors] = useState<Errors>({});
  const [showPassword, setShowPassword] = useState(false);
  const [busy, setBusy] = useState(false);

  // Step 2: Email + SMS verification state
  const [verification, setVerification] = useState<VerificationSession | null>(null);
  const [emailCode, setEmailCode] = useState("");
  const [smsCode, setSmsCode] = useState("");
  const [otpErrors, setOtpErrors] = useState<OtpErrors>({});
  const [emailCooldown, setEmailCooldown] = useState(0);
  const [smsCooldown, setSmsCooldown] = useState(0);
  const [resending, setResending] = useState<"EMAIL" | "SMS" | null>(null);

  useEffect(() => {
    setErrors({});
    setOtpErrors({});
    setVerification(null);
    setEmailCode("");
    setSmsCode("");
    setEmailCooldown(0);
    setSmsCooldown(0);
  }, [mode]);

  useEffect(() => {
    if (emailCooldown <= 0 && smsCooldown <= 0) return;
    const timer = window.setInterval(() => {
      setEmailCooldown((c) => (c > 0 ? c - 1 : 0));
      setSmsCooldown((c) => (c > 0 ? c - 1 : 0));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [emailCooldown > 0 || smsCooldown > 0]);

  if (user) return <Navigate to={from} replace />;

  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement>) => {
    setF({ ...f, [k]: e.target.value });
    setErrors({ ...errors, [k]: undefined });
  };

  const setPhone = (next: string) => {
    setF({ ...f, phone: next });
    setErrors({ ...errors, phone: undefined });
  };

  const handleCooldownOrRateError = (e: ApiError): boolean => {
    if (e.code === "RESEND_COOLDOWN") {
      const sec = Number(e.data?.retryAfterSeconds) || 60;
      const ch = e.data?.channel;
      if (ch === "EMAIL") setEmailCooldown(sec);
      if (ch === "SMS") setSmsCooldown(sec);
      toast.error(t("auth.otp.err.cooldown", { s: sec }));
      return true;
    }
    if (e.code === "RATE_LIMIT_EXCEEDED") {
      const sec = Number(e.data?.retryAfterSeconds) || 60;
      const mins = Math.max(1, Math.ceil(sec / 60));
      toast.error(t("auth.otp.err.rateLimit", { m: mins }));
      return true;
    }
    return false;
  };

  const submitForm = async (e: FormEvent) => {
    e.preventDefault();
    const err: Errors = {};
    if (!isValidEmail(f.email)) err.email = t("auth.err.email");
    if (mode === "register") {
      if (f.name.trim().length < 2) err.name = t("auth.err.name");
      if (!isValidPassword(f.password)) err.password = t("auth.err.password");
      if (!isValidPhone(f.phone)) err.phone = t("auth.err.phone");
    } else if (!f.password) {
      err.password = t("auth.err.passwordRequired");
    }
    setErrors(err);
    if (Object.keys(err).length) return;

    setBusy(true);
    try {
      if (mode === "login") {
        const res = await api<{ token: string; user: User }>("/auth/login", {
          method: "POST",
          body: { email: f.email.trim(), password: f.password },
        });
        signIn(res.token, res.user);
        toast.success(t("auth.welcomeBack", { name: res.user.name }));
        navigate(from, { replace: true });
        return;
      }

      const res = await api<StartRegisterResponse>("/auth/register/start", {
        method: "POST",
        body: {
          name: f.name.trim(),
          email: f.email.trim().toLowerCase(),
          phone: f.phone.trim(),
          password: f.password,
        },
      });
      setVerification({
        verificationId: res.verificationId,
        emailMasked: res.emailMasked,
        phoneMasked: res.phoneMasked,
      });
      setEmailCode("");
      setSmsCode("");
      setOtpErrors({});
      setEmailCooldown(res.resendCooldownSeconds);
      setSmsCooldown(res.resendCooldownSeconds);
      toast.success(t("auth.otp.codesSent"));
    } catch (e) {
      if (e instanceof ApiError) {
        if (e.code === "USER_BANNED") {
          // Global BanModal is opened automatically by api.ts
          return;
        }
        if (handleCooldownOrRateError(e)) return;
        if (e.code === "INVALID_NAME") {
          setErrors({ name: t("auth.err.name") });
          return;
        }
        if (e.code === "INVALID_EMAIL") {
          setErrors({ email: t("auth.err.email") });
          return;
        }
        if (e.code === "EMAIL_IN_USE") {
          setErrors({ email: t("auth.err.emailInUse") });
          toast.error(t("auth.err.emailInUse"));
          return;
        }
        if (e.code === "INVALID_PHONE") {
          setErrors({ phone: t("auth.err.phone") });
          return;
        }
        if (e.code === "PHONE_IN_USE") {
          setErrors({ phone: t("auth.err.phoneInUse") });
          toast.error(t("auth.err.phoneInUse"));
          return;
        }
        if (e.code === "INVALID_PASSWORD") {
          setErrors({ password: t("auth.err.password") });
          return;
        }
        if (e.code === "INVALID_CREDENTIALS") {
          toast.error(t("auth.err.wrongCredentials"));
          return;
        }
      }
      toast.error((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const submitVerify = async (e: FormEvent) => {
    e.preventDefault();
    if (!verification) return;

    const err: OtpErrors = {};
    if (!/^\d{6}$/.test(emailCode)) err.emailCode = t("auth.otp.err.sixDigits");
    if (!/^\d{6}$/.test(smsCode)) err.smsCode = t("auth.otp.err.sixDigits");
    setOtpErrors(err);
    if (Object.keys(err).length) return;

    setBusy(true);
    try {
      const res = await api<{ token: string; user: User }>("/auth/register/verify", {
        method: "POST",
        body: {
          verificationId: verification.verificationId,
          emailCode,
          smsCode,
        },
      });
      signIn(res.token, res.user);
      toast.success(t("auth.welcome", { name: res.user.name }));
      navigate(from, { replace: true });
    } catch (e) {
      if (e instanceof ApiError) {
        if (e.code === "VERIFICATION_EXPIRED") {
          toast.error(t("auth.otp.err.sessionExpired"));
          setVerification(null);
          return;
        }
        if (e.code === "INVALID_BOTH_CODES") {
          const er = e.data?.emailRemainingAttempts;
          const sr = e.data?.smsRemainingAttempts;
          setOtpErrors({
            emailCode: typeof er === "number" ? t("auth.otp.err.wrongRemaining", { n: er }) : t("auth.otp.err.wrong"),
            smsCode: typeof sr === "number" ? t("auth.otp.err.wrongRemaining", { n: sr }) : t("auth.otp.err.wrong"),
          });
          return;
        }
        if (e.code === "INVALID_EMAIL_CODE") {
          const rem = e.data?.remainingAttempts;
          setOtpErrors({
            emailCode: typeof rem === "number" ? t("auth.otp.err.wrongRemaining", { n: rem }) : t("auth.otp.err.wrong"),
          });
          return;
        }
        if (e.code === "INVALID_SMS_CODE") {
          const rem = e.data?.remainingAttempts;
          setOtpErrors({
            smsCode: typeof rem === "number" ? t("auth.otp.err.wrongRemaining", { n: rem }) : t("auth.otp.err.wrong"),
          });
          return;
        }
        if (e.code === "EMAIL_CODE_EXPIRED") {
          setOtpErrors({ emailCode: t("auth.otp.err.codeExpired") });
          return;
        }
        if (e.code === "SMS_CODE_EXPIRED") {
          setOtpErrors({ smsCode: t("auth.otp.err.codeExpired") });
          return;
        }
        if (e.code === "EMAIL_CODE_LOCKED") {
          setOtpErrors({ emailCode: t("auth.otp.err.maxAttempts") });
          return;
        }
        if (e.code === "SMS_CODE_LOCKED") {
          setOtpErrors({ smsCode: t("auth.otp.err.maxAttempts") });
          return;
        }
        if (e.code === "EMAIL_IN_USE") {
          toast.error(t("auth.err.emailInUse"));
          setVerification(null);
          setErrors({ email: t("auth.err.emailInUse") });
          return;
        }
        if (e.code === "PHONE_IN_USE") {
          toast.error(t("auth.err.phoneInUse"));
          setVerification(null);
          setErrors({ phone: t("auth.err.phoneInUse") });
          return;
        }
      }
      toast.error((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const resendChannel = async (channel: "EMAIL" | "SMS") => {
    if (!verification || resending) return;
    setResending(channel);
    try {
      const res = await api<ResendResponse>("/auth/register/resend", {
        method: "POST",
        body: { verificationId: verification.verificationId, channel },
      });
      if (channel === "EMAIL") {
        setEmailCooldown(res.resendCooldownSeconds);
        setEmailCode("");
        setOtpErrors((prev) => ({ ...prev, emailCode: undefined }));
        toast.success(t("auth.otp.emailResent"));
      } else {
        setSmsCooldown(res.resendCooldownSeconds);
        setSmsCode("");
        setOtpErrors((prev) => ({ ...prev, smsCode: undefined }));
        toast.success(t("auth.otp.smsResent"));
      }
    } catch (e) {
      if (e instanceof ApiError) {
        if (e.code === "VERIFICATION_EXPIRED") {
          toast.error(t("auth.otp.err.sessionExpired"));
          setVerification(null);
          return;
        }
        if (handleCooldownOrRateError(e)) return;
      }
      toast.error((e as Error).message);
    } finally {
      setResending(null);
    }
  };

  const isLogin = mode === "login";
  const pwChecks = checkPasswordRules(f.password);
  const pwRules: { key: keyof typeof pwChecks; label: string }[] = [
    { key: "length", label: t("auth.pw.length") },
    { key: "upper", label: t("auth.pw.upper") },
    { key: "lower", label: t("auth.pw.lower") },
    { key: "digit", label: t("auth.pw.digit") },
    { key: "special", label: t("auth.pw.special") },
  ];

  if (!isLogin && verification) {
    return (
      <div className="page grid min-h-[calc(100vh-10rem)] place-items-center py-10">
        <div className="w-full max-w-md">
          <div className="mb-6 text-center">
            <span className="mx-auto mb-4 grid h-12 w-12 place-items-center rounded-2xl bg-brand-700 text-white shadow">
              <ShieldCheck size={24} />
            </span>
            <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-white">{t("auth.otp.title")}</h1>
            <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">{t("auth.otp.subtitle")}</p>
          </div>

          <form onSubmit={submitVerify} noValidate className="card space-y-5 p-6">
            <button
              type="button"
              onClick={() => setVerification(null)}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-500 hover:text-brand-700 dark:text-slate-400 dark:hover:text-brand-300"
            >
              <ArrowLeft size={14} /> {t("auth.otp.editInfo")}
            </button>

            {/* Email OTP */}
            <div className="space-y-2 rounded-xl border border-slate-200/80 bg-slate-50/70 p-3.5 dark:border-slate-800 dark:bg-slate-800/40">
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 text-sm font-semibold text-slate-800 dark:text-slate-100">
                  <Mail size={15} className="text-brand-600 dark:text-brand-400" />
                  {t("auth.otp.emailLabel")}
                </span>
                <button
                  type="button"
                  onClick={() => resendChannel("EMAIL")}
                  disabled={emailCooldown > 0 || resending !== null}
                  className="inline-flex items-center gap-1 text-xs font-semibold text-brand-700 hover:underline disabled:cursor-not-allowed disabled:opacity-50 dark:text-brand-300"
                >
                  <RefreshCw size={12} className={resending === "EMAIL" ? "animate-spin" : ""} />
                  {emailCooldown > 0 ? t("auth.otp.resendWait", { s: emailCooldown }) : t("auth.otp.resend")}
                </button>
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {t("auth.otp.sentTo", { target: verification.emailMasked })}
              </p>
              <Field error={otpErrors.emailCode}>
                <input
                  className={`input text-center font-mono text-lg tracking-[0.4em] ${otpErrors.emailCode ? "input-error" : ""}`}
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  maxLength={6}
                  placeholder="000000"
                  value={emailCode}
                  onChange={(e) => {
                    setEmailCode(cleanOtp(e.target.value));
                    if (otpErrors.emailCode) setOtpErrors({ ...otpErrors, emailCode: undefined });
                  }}
                />
              </Field>
            </div>

            {/* SMS OTP */}
            <div className="space-y-2 rounded-xl border border-slate-200/80 bg-slate-50/70 p-3.5 dark:border-slate-800 dark:bg-slate-800/40">
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 text-sm font-semibold text-slate-800 dark:text-slate-100">
                  <Smartphone size={15} className="text-brand-600 dark:text-brand-400" />
                  {t("auth.otp.smsLabel")}
                </span>
                <button
                  type="button"
                  onClick={() => resendChannel("SMS")}
                  disabled={smsCooldown > 0 || resending !== null}
                  className="inline-flex items-center gap-1 text-xs font-semibold text-brand-700 hover:underline disabled:cursor-not-allowed disabled:opacity-50 dark:text-brand-300"
                >
                  <RefreshCw size={12} className={resending === "SMS" ? "animate-spin" : ""} />
                  {smsCooldown > 0 ? t("auth.otp.resendWait", { s: smsCooldown }) : t("auth.otp.resend")}
                </button>
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {t("auth.otp.sentTo", { target: verification.phoneMasked })}
              </p>
              <Field error={otpErrors.smsCode}>
                <input
                  className={`input text-center font-mono text-lg tracking-[0.4em] ${otpErrors.smsCode ? "input-error" : ""}`}
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  maxLength={6}
                  placeholder="000000"
                  value={smsCode}
                  onChange={(e) => {
                    setSmsCode(cleanOtp(e.target.value));
                    if (otpErrors.smsCode) setOtpErrors({ ...otpErrors, smsCode: undefined });
                  }}
                />
              </Field>
            </div>

            <p className="text-center text-xs text-slate-500 dark:text-slate-400">{t("auth.otp.validityHint")}</p>

            <button className="btn-primary w-full py-3" disabled={busy || emailCode.length !== 6 || smsCode.length !== 6}>
              {busy && <Spinner className="h-4 w-4" />}
              {t("auth.otp.verifyAndCreate")}
            </button>
          </form>
        </div>
      </div>
    );
  }

  return (
    <div className="page grid min-h-[calc(100vh-10rem)] place-items-center py-10">
      <div className="w-full max-w-md">
        <div className="mb-6 text-center">
          <LogoMark className="mx-auto mb-4 h-16 w-16 rounded-2xl" />
          <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-white">{isLogin ? t("auth.loginTitle") : t("auth.registerTitle")}</h1>
          <p className="mt-1 text-slate-500 dark:text-slate-400">{isLogin ? t("auth.loginSubtitle") : t("auth.registerSubtitle")}</p>
        </div>
        <form onSubmit={submitForm} noValidate className="card space-y-4 p-6">
          {!isLogin && (
            <Field label={t("auth.name")} error={errors.name}>
              <input className={`input ${errors.name ? "input-error" : ""}`} autoComplete="name" value={f.name} onChange={set("name")} />
            </Field>
          )}
          <Field label={t("auth.email")} error={errors.email}>
            <input
              className={`input ${errors.email ? "input-error" : ""}`}
              type="email"
              autoComplete="email"
              placeholder={t("auth.emailPlaceholder")}
              value={f.email}
              onChange={set("email")}
            />
          </Field>
          {!isLogin && (
            <Field label={t("auth.phone")} error={errors.phone} hint={t("auth.phoneHint")}>
              <TrPhoneInput value={f.phone} onChange={setPhone} hasError={Boolean(errors.phone)} />
            </Field>
          )}
          <Field label={t("auth.password")} error={errors.password}>
            <div className="relative">
              <input
                className={`input pr-10 ${errors.password ? "input-error" : ""}`}
                type={showPassword ? "text" : "password"}
                autoComplete={isLogin ? "current-password" : "new-password"}
                maxLength={isLogin ? undefined : 24}
                value={f.password}
                onChange={set("password")}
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
            {isLogin && (
              <div className="mt-1.5 text-right">
                <Link to="/forgot-password" className="text-xs font-medium text-brand-700 hover:underline dark:text-brand-300">
                  {t("forgot.link")}
                </Link>
              </div>
            )}
            {!isLogin && (
              <ul className="mt-2 grid grid-cols-1 gap-1 rounded-xl bg-slate-50 p-2.5 text-xs dark:bg-slate-800/60">
                {pwRules.map(({ key, label }) => {
                  const ok = pwChecks[key];
                  return (
                    <li
                      key={key}
                      className={`flex items-center gap-1.5 transition-colors ${
                        ok
                          ? "font-medium text-emerald-600 dark:text-emerald-400"
                          : "text-slate-500 dark:text-slate-400"
                      }`}
                    >
                      {ok ? <Check size={13} className="shrink-0" /> : <Circle size={12} className="shrink-0 opacity-60" />}
                      <span>{label}</span>
                    </li>
                  );
                })}
              </ul>
            )}
          </Field>
          <button className="btn-primary w-full py-3" disabled={busy}>
            {busy && <Spinner className="h-4 w-4" />}
            {isLogin ? t("nav.login") : t("auth.otp.sendCodes")}
          </button>
        </form>
        <p className="mt-5 text-center text-sm text-slate-600 dark:text-slate-300">
          {isLogin ? t("auth.noAccount") : t("auth.haveAccount")}{" "}
          <Link to={isLogin ? "/register" : "/login"} state={location.state} className="font-semibold text-brand-700 dark:text-brand-300 hover:underline">
            {isLogin ? t("nav.register") : t("nav.login")}
          </Link>
        </p>
      </div>
    </div>
  );
}
