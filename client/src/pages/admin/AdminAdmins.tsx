import { FormEvent, useCallback, useEffect, useState } from "react";
import { Code2, Shield, ShieldPlus, Trash2 } from "lucide-react";
import toast from "react-hot-toast";
import { adminApi } from "../../adminApi";
import { useAdminAuth } from "../../adminAuth";
import { useAdminLiveRefresh } from "../../adminSocket";
import { AdminAccount } from "../../types";
import { formatDateTime, useT } from "../../i18n";
import { PageLoader, Spinner } from "../../components/ui";

interface AdminsResponse {
  admins: AdminAccount[];
  configuredEmails: string[];
  pendingConfigEmails: string[];
}

export default function AdminAdmins() {
  const t = useT();
  const { admin: currentAdmin } = useAdminAuth();
  const [data, setData] = useState<AdminsResponse | null>(null);
  const [email, setEmail] = useState("");
  const [adding, setAdding] = useState(false);
  const [revokingId, setRevokingId] = useState<number | null>(null);

  const load = useCallback(() => {
    adminApi<AdminsResponse>("/admins")
      .then(setData)
      .catch((e) => toast.error((e as Error).message));
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  useAdminLiveRefresh(["admins", "users"], load);

  const grantAdmin = async (e: FormEvent) => {
    e.preventDefault();
    const cleaned = email.trim().toLowerCase();
    if (!cleaned || !cleaned.includes("@")) {
      toast.error(t("admin.admins.invalidEmail"));
      return;
    }
    setAdding(true);
    try {
      await adminApi("/admins", {
        method: "POST",
        body: { email: cleaned },
      });
      toast.success(t("admin.admins.toastGranted", { email: cleaned }));
      setEmail("");
      load();
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setAdding(false);
    }
  };

  const revokeAdmin = async (a: AdminAccount) => {
    if (!window.confirm(t("admin.admins.confirmRevoke", { name: a.name, email: a.email }))) return;
    setRevokingId(a.id);
    try {
      await adminApi(`/admins/${a.id}`, { method: "DELETE" });
      toast.success(t("admin.admins.toastRevoked", { email: a.email }));
      load();
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setRevokingId(null);
    }
  };

  if (!data) return <PageLoader />;

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-white">{t("admin.admins.title")}</h1>
        <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">{t("admin.admins.subtitle")}</p>
      </div>

      {/* Add Admin Form */}
      <div className="card p-5">
        <h2 className="mb-3 flex items-center gap-2 text-sm font-bold text-slate-900 dark:text-white">
          <ShieldPlus size={17} className="text-brand-600" /> {t("admin.admins.addHeading")}
        </h2>
        <form onSubmit={grantAdmin} className="flex flex-col gap-2.5 sm:flex-row">
          <input
            type="email"
            className="input flex-1"
            placeholder={t("admin.admins.emailPlaceholder")}
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            required
          />
          <button type="submit" disabled={adding} className="btn-primary shrink-0">
            {adding ? <Spinner className="h-4 w-4" /> : <ShieldPlus size={16} />}
            {t("admin.admins.grantBtn")}
          </button>
        </form>
        <p className="mt-2.5 text-xs text-slate-500 dark:text-slate-400">
          {t("admin.admins.addHintBefore")}{" "}
          <code className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[11px] dark:bg-slate-800">
            server/src/adminEmails.ts
          </code>{" "}
          {t("admin.admins.addHintAfter")}
        </p>
      </div>

      {/* Active Admins List */}
      <div className="card overflow-hidden">
        <div className="border-b border-slate-100 px-5 py-4 dark:border-slate-800">
          <h2 className="flex items-center gap-2 font-semibold text-slate-900 dark:text-white">
            <Shield size={17} className="text-brand-600" /> {t("admin.admins.listHeading", { n: data.admins.length })}
          </h2>
        </div>
        <div className="divide-y divide-slate-100 dark:divide-slate-800">
          {data.admins.map((a) => {
            const isMe = currentAdmin?.id === a.id;
            return (
              <div key={a.id} className="flex flex-wrap items-center justify-between gap-3 px-5 py-4">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-semibold text-slate-900 dark:text-white">{a.name}</span>
                    {isMe && (
                      <span className="rounded-full bg-brand-100 px-2 py-0.5 text-[10px] font-bold text-brand-800 dark:bg-brand-900/60 dark:text-brand-200">
                        {t("admin.admins.you")}
                      </span>
                    )}
                    {a.isConfigAdmin ? (
                      <span className="inline-flex items-center gap-1 rounded-full bg-indigo-50 px-2 py-0.5 text-[10px] font-bold text-indigo-700 ring-1 ring-indigo-200 dark:bg-indigo-950/50 dark:text-indigo-300 dark:ring-indigo-800">
                        <Code2 size={10} /> {t("admin.admins.configBadge")}
                      </span>
                    ) : (
                      <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-semibold text-emerald-700 ring-1 ring-emerald-200 dark:bg-emerald-500/10 dark:text-emerald-300 dark:ring-emerald-500/30">
                        {t("admin.admins.panelBadge")}
                      </span>
                    )}
                  </div>
                  <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                    {a.email} {a.phone ? `· ${a.phone}` : ""}
                    {a.createdAt ? ` · ${t("admin.users.registeredAt", { date: formatDateTime(a.createdAt, t.lang) })}` : ""}
                  </p>
                </div>

                <div>
                  {isMe ? (
                    <span className="text-xs text-slate-400">{t("admin.admins.activeSession")}</span>
                  ) : a.isConfigAdmin ? (
                    <span className="text-xs text-slate-400" title={t("admin.admins.fixedInCodeHint")}>
                      {t("admin.admins.fixedInCode")}
                    </span>
                  ) : (
                    <button
                      type="button"
                      disabled={revokingId === a.id}
                      onClick={() => revokeAdmin(a)}
                      className="btn-danger btn-sm"
                    >
                      {revokingId === a.id ? <Spinner className="h-3.5 w-3.5" /> : <Trash2 size={13} />}
                      {t("admin.admins.revokeBtn")}
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Code Config Info Box */}
      <div className="card space-y-3 border-indigo-200/80 bg-indigo-50/40 p-5 dark:border-indigo-900/50 dark:bg-indigo-950/20">
        <h3 className="flex items-center gap-2 text-sm font-bold text-indigo-950 dark:text-indigo-200">
          <Code2 size={16} /> {t("admin.admins.configInfoTitle")}
        </h3>
        <p className="text-xs leading-relaxed text-indigo-900/80 dark:text-indigo-200/80">
          {t.lang === "tr" ? (
            <>
              <code className="rounded bg-white/80 px-1.5 py-0.5 font-mono dark:bg-slate-900">
                server/src/adminEmails.ts
              </code>{" "}
              {t("admin.admins.configInfoMid")}{" "}
              <code className="rounded bg-white/80 px-1.5 py-0.5 font-mono dark:bg-slate-900">CONFIG_ADMIN_EMAILS</code>{" "}
              {t("admin.admins.configInfoEnd")}
            </>
          ) : (
            <>
              <code className="rounded bg-white/80 px-1.5 py-0.5 font-mono dark:bg-slate-900">CONFIG_ADMIN_EMAILS</code>{" "}
              {t("admin.admins.configInfoMid")}{" "}
              <code className="rounded bg-white/80 px-1.5 py-0.5 font-mono dark:bg-slate-900">
                server/src/adminEmails.ts
              </code>{" "}
              {t("admin.admins.configInfoEnd")}
            </>
          )}
        </p>

        {data.pendingConfigEmails.length > 0 && (
          <div className="rounded-xl border border-indigo-200 bg-white/80 p-3 text-xs dark:border-indigo-800 dark:bg-slate-900/70">
            <p className="font-semibold text-indigo-900 dark:text-indigo-200">{t("admin.admins.pendingConfigTitle")}</p>
            <ul className="mt-1.5 flex flex-wrap gap-1.5">
              {data.pendingConfigEmails.map((em) => (
                <li key={em} className="rounded-md bg-indigo-50 px-2 py-0.5 font-mono text-indigo-800 dark:bg-indigo-950 dark:text-indigo-200">
                  {em}
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </div>
  );
}
