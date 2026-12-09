import { FormEvent, useState } from "react";
import toast from "react-hot-toast";
import { api, ApiError } from "../api";
import { useAuth } from "../auth";
import { useT } from "../i18n";
import { User } from "../types";
import { formatTrPhoneInput, isValidPassword, isValidPhone } from "../lib/validate";
import { Field, Spinner, TrPhoneInput } from "../components/ui";
import PasswordRules from "../components/PasswordRules";

export default function Profile() {
  const t = useT();
  const { user, updateUser } = useAuth();
  const [name, setName] = useState(user?.name ?? "");
  const [phone, setPhone] = useState(formatTrPhoneInput(user?.phone ?? ""));
  const [errors, setErrors] = useState<{ name?: string; phone?: string }>({});
  const [saving, setSaving] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const err: typeof errors = {};
    if (name.trim().length < 2) err.name = t("auth.err.name");
    if (!isValidPhone(phone)) err.phone = t("auth.err.phone");
    setErrors(err);
    if (Object.keys(err).length) return;
    setSaving(true);
    try {
      const res = await api<{ user: User }>("/auth/profile", { method: "PUT", body: { name: name.trim(), phone: phone.trim() } });
      updateUser(res.user);
      toast.success(t("profile.saved"));
    } catch (e) {
      if (e instanceof ApiError) {
        if (e.code === "INVALID_NAME") {
          setErrors({ name: t("auth.err.name") });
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
      }
      toast.error((e as Error).message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="page max-w-xl py-10">
      <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-white">{t("nav.profile")}</h1>
      <p className="mb-6 mt-1 text-slate-500 dark:text-slate-400">{t("profile.subtitle")}</p>
      <form onSubmit={submit} noValidate className="card space-y-5 p-6">
        <div className="flex items-center gap-4 border-b border-slate-100 dark:border-slate-800 pb-5">
          <span className="grid h-14 w-14 place-items-center rounded-full bg-brand-100 dark:bg-brand-900/60 text-xl font-bold text-brand-800 dark:text-brand-200">
            {user?.name.charAt(0).toLocaleUpperCase("tr")}
          </span>
          <div>
            <p className="font-semibold text-slate-900 dark:text-white">{user?.name}</p>
            <p className="text-sm text-slate-500 dark:text-slate-400">{user?.email}</p>
          </div>
        </div>
        <Field label={t("auth.name")} error={errors.name}>
          <input
            className={`input ${errors.name ? "input-error" : ""}`}
            value={name}
            onChange={(e) => {
              setName(e.target.value);
              if (errors.name) setErrors({ ...errors, name: undefined });
            }}
          />
        </Field>
        <Field label={t("auth.email")} hint={t("profile.emailHint")}>
          <input className="input" value={user?.email ?? ""} disabled />
        </Field>
        <Field label={t("auth.phone")} error={errors.phone} hint={t("auth.phoneHint")}>
          <TrPhoneInput
            value={phone}
            onChange={(next) => {
              setPhone(next);
              if (errors.phone) setErrors({ ...errors, phone: undefined });
            }}
            hasError={Boolean(errors.phone)}
          />
        </Field>
        <div className="flex justify-end">
          <button className="btn-primary" disabled={saving}>
            {saving && <Spinner className="h-4 w-4" />} {t("profile.save")}
          </button>
        </div>
      </form>

      <ChangePasswordForm />
    </div>
  );
}

function ChangePasswordForm() {
  const t = useT();
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [errors, setErrors] = useState<{ current?: string; next?: string }>({});
  const [saving, setSaving] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const err: typeof errors = {};
    if (!current) err.current = t("auth.err.passwordRequired");
    if (!isValidPassword(next)) err.next = t("auth.err.password");
    setErrors(err);
    if (Object.keys(err).length) return;

    setSaving(true);
    try {
      await api("/auth/password", { method: "PUT", body: { currentPassword: current, newPassword: next } });
      setCurrent("");
      setNext("");
      toast.success(t("profile.password.saved"));
    } catch (e) {
      if (e instanceof ApiError) {
        if (e.code === "WRONG_PASSWORD") {
          setErrors({ current: t("profile.password.wrongCurrent") });
          return;
        }
        if (e.code === "SAME_PASSWORD") {
          setErrors({ next: t("profile.password.same") });
          return;
        }
        if (e.code === "INVALID_PASSWORD") {
          setErrors({ next: t("auth.err.password") });
          return;
        }
      }
      toast.error((e as Error).message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <form onSubmit={submit} noValidate className="card mt-6 space-y-5 p-6">
      <h2 className="text-lg font-semibold text-slate-900 dark:text-white">{t("profile.password.title")}</h2>
      <Field label={t("profile.password.current")} error={errors.current}>
        <input
          className={`input ${errors.current ? "input-error" : ""}`}
          type="password"
          autoComplete="current-password"
          value={current}
          onChange={(e) => {
            setCurrent(e.target.value);
            if (errors.current) setErrors({ ...errors, current: undefined });
          }}
        />
      </Field>
      <Field label={t("profile.password.new")} error={errors.next}>
        <input
          className={`input ${errors.next ? "input-error" : ""}`}
          type="password"
          autoComplete="new-password"
          maxLength={24}
          value={next}
          onChange={(e) => {
            setNext(e.target.value);
            if (errors.next) setErrors({ ...errors, next: undefined });
          }}
        />
        <PasswordRules password={next} />
      </Field>
      <div className="flex justify-end">
        <button className="btn-primary" disabled={saving}>
          {saving && <Spinner className="h-4 w-4" />} {t("profile.password.submit")}
        </button>
      </div>
    </form>
  );
}
