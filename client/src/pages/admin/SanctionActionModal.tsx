import { FormEvent, useEffect, useState } from "react";
import { AlertTriangle, Ban } from "lucide-react";
import toast from "react-hot-toast";
import { adminApi } from "../../adminApi";
import { useT } from "../../i18n";
import { Field, Modal, Spinner } from "../../components/ui";

const BAN_DURATIONS: { days: number | null; isPermanent: boolean }[] = [
  { days: 1, isPermanent: false },
  { days: 3, isPermanent: false },
  { days: 5, isPermanent: false },
  { days: 7, isPermanent: false },
  { days: 30, isPermanent: false },
  { days: 90, isPermanent: false },
  { days: null, isPermanent: true },
];

export interface SanctionTarget {
  userId: number;
  userName: string;
  userEmail?: string;
  initialMode?: "WARNING" | "BAN";
  sourceType?: "LISTING" | "MESSAGE" | "REPORT" | "MANUAL";
  sourceId?: number;
}

export default function SanctionActionModal({
  target,
  onClose,
  onDone,
}: {
  target: SanctionTarget | null;
  onClose: () => void;
  onDone: () => void;
}) {
  const t = useT();
  const [mode, setMode] = useState<"WARNING" | "BAN">("WARNING");
  const [selectedIdx, setSelectedIdx] = useState(0);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (target) {
      setMode(target.initialMode ?? "WARNING");
      setSelectedIdx(0);
      setReason("");
    }
  }, [target]);

  if (!target) return null;

  const durationLabel = (d: { days: number | null; isPermanent: boolean }) =>
    d.isPermanent ? t("admin.sanction.perma") : t("admin.sanction.days", { n: d.days! });

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const trimmed = reason.trim();
    if (trimmed.length < 3) {
      toast.error(t("admin.sanction.reasonMin"));
      return;
    }
    setBusy(true);
    try {
      if (mode === "WARNING") {
        await adminApi(`/users/${target.userId}/warn`, {
          method: "POST",
          body: {
            reason: trimmed,
            sourceType: target.sourceType ?? "MANUAL",
            sourceId: target.sourceId,
          },
        });
        toast.success(t("admin.sanction.toastWarned", { name: target.userName }));
      } else {
        const chosen = BAN_DURATIONS[selectedIdx];
        await adminApi(`/users/${target.userId}/ban`, {
          method: "POST",
          body: {
            reason: trimmed,
            durationDays: chosen.days,
            isPermanent: chosen.isPermanent,
            sourceType: target.sourceType ?? "MANUAL",
            sourceId: target.sourceId,
          },
        });
        toast.success(t("admin.sanction.toastBanned", { name: target.userName, duration: durationLabel(chosen) }));
      }
      onDone();
      onClose();
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open={Boolean(target)}
      onClose={onClose}
      title={
        <span className="flex items-center gap-2">
          {mode === "BAN" ? <Ban size={17} className="text-red-600" /> : <AlertTriangle size={17} className="text-amber-500" />}
          {t("admin.sanction.title")}
        </span>
      }
    >
      <form onSubmit={submit} className="space-y-4 p-5">
        <div className="rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-sm dark:border-slate-800 dark:bg-slate-800/50">
          <p className="font-semibold text-slate-900 dark:text-white">{target.userName}</p>
          {target.userEmail && <p className="text-xs text-slate-500 dark:text-slate-400">{target.userEmail}</p>}
        </div>

        <div className="grid grid-cols-2 gap-2 rounded-xl bg-slate-100 p-1 dark:bg-slate-800">
          <button
            type="button"
            onClick={() => setMode("WARNING")}
            className={`flex items-center justify-center gap-1.5 rounded-lg py-2 text-sm font-semibold transition ${
              mode === "WARNING"
                ? "bg-white text-amber-700 shadow-sm dark:bg-slate-900 dark:text-amber-300"
                : "text-slate-500 hover:text-slate-800 dark:text-slate-400"
            }`}
          >
            <AlertTriangle size={15} /> {t("admin.sanction.modeWarn")}
          </button>
          <button
            type="button"
            onClick={() => setMode("BAN")}
            className={`flex items-center justify-center gap-1.5 rounded-lg py-2 text-sm font-semibold transition ${
              mode === "BAN"
                ? "bg-red-600 text-white shadow-sm"
                : "text-slate-500 hover:text-slate-800 dark:text-slate-400"
            }`}
          >
            <Ban size={15} /> {t("admin.sanction.modeBan")}
          </button>
        </div>

        {mode === "BAN" && (
          <Field label={t("admin.sanction.durationLabel")}>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              {BAN_DURATIONS.map((d, idx) => (
                <button
                  key={d.isPermanent ? "perma" : d.days}
                  type="button"
                  onClick={() => setSelectedIdx(idx)}
                  className={`rounded-xl border px-2.5 py-2 text-xs font-semibold transition ${
                    selectedIdx === idx
                      ? d.isPermanent
                        ? "border-red-600 bg-red-600 text-white"
                        : "border-red-500 bg-red-50 text-red-700 dark:bg-red-950/50 dark:text-red-300"
                      : "border-slate-200 bg-white text-slate-700 hover:border-slate-300 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300"
                  } ${d.isPermanent ? "col-span-2" : ""}`}
                >
                  {durationLabel(d)}
                </button>
              ))}
            </div>
            <p className="mt-1.5 text-xs text-slate-500 dark:text-slate-400">{t("admin.sanction.banHint")}</p>
          </Field>
        )}

        <Field label={mode === "BAN" ? t("admin.sanction.banReasonLabel") : t("admin.sanction.warnReasonLabel")}>
          <textarea
            className="input min-h-[100px] resize-y"
            placeholder={mode === "BAN" ? t("admin.sanction.banPlaceholder") : t("admin.sanction.warnPlaceholder")}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            maxLength={1000}
            required
          />
        </Field>

        <div className="flex justify-end gap-2 pt-1">
          <button type="button" onClick={onClose} className="btn-secondary">
            {t("admin.listings.cancel")}
          </button>
          <button
            type="submit"
            disabled={busy || reason.trim().length < 3}
            className={mode === "BAN" ? "btn bg-red-600 text-white hover:bg-red-700" : "btn bg-amber-500 text-white hover:bg-amber-600"}
          >
            {busy && <Spinner className="h-4 w-4" />}
            {mode === "BAN" ? t("admin.sanction.applyBan", { duration: durationLabel(BAN_DURATIONS[selectedIdx]) }) : t("admin.sanction.sendWarn")}
          </button>
        </div>
      </form>
    </Modal>
  );
}
