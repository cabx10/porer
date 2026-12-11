import { FormEvent, useEffect, useState } from "react";
import { AlertTriangle, Ban } from "lucide-react";
import toast from "react-hot-toast";
import { adminApi } from "../../adminApi";
import { Field, Modal, Spinner } from "../../components/ui";

const BAN_DURATIONS: { label: string; days: number | null; isPermanent: boolean }[] = [
  { label: "1 Gün", days: 1, isPermanent: false },
  { label: "3 Gün", days: 3, isPermanent: false },
  { label: "5 Gün", days: 5, isPermanent: false },
  { label: "7 Gün", days: 7, isPermanent: false },
  { label: "30 Gün", days: 30, isPermanent: false },
  { label: "90 Gün", days: 90, isPermanent: false },
  { label: "Perma (Kalıcı)", days: null, isPermanent: true },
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

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const trimmed = reason.trim();
    if (trimmed.length < 3) {
      toast.error("Lütfen en az 3 karakterlik bir sebep yazın.");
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
        toast.success(`${target.userName} kullanıcısına uyarı verildi.`);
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
        toast.success(`${target.userName} kullanıcısına ${chosen.label} ban uygulandı.`);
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
          Kullanıcıya Ceza / Uyarı Uygula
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
            <AlertTriangle size={15} /> Uyarı Ver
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
            <Ban size={15} /> Banla
          </button>
        </div>

        {mode === "BAN" && (
          <Field label="Ban Süresi">
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              {BAN_DURATIONS.map((d, idx) => (
                <button
                  key={d.label}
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
                  {d.label}
                </button>
              ))}
            </div>
            <p className="mt-1.5 text-xs text-slate-500 dark:text-slate-400">
              Banlanan kullanıcının aktif oturumu anında sonlandırılır, sisteme girmesi engellenir ve yayındaki ilanları ban süresince gizlenir.
            </p>
          </Field>
        )}

        <Field label={mode === "BAN" ? "Ban Sebebi (kullanıcıya gösterilecek)" : "Uyarı Sebebi (kullanıcıya gösterilecek)"}>
          <textarea
            className="input min-h-[100px] resize-y"
            placeholder={
              mode === "BAN"
                ? "Örn. Yasaklı ilan içeriği / hakaret içeren mesajlaşma nedeniyle uzaklaştırıldınız."
                : "Örn. İlan açıklamalarında yanıltıcı bilgi paylaşımı yapmayınız."
            }
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            maxLength={1000}
            required
          />
        </Field>

        <div className="flex justify-end gap-2 pt-1">
          <button type="button" onClick={onClose} className="btn-secondary">
            Vazgeç
          </button>
          <button
            type="submit"
            disabled={busy || reason.trim().length < 3}
            className={mode === "BAN" ? "btn bg-red-600 text-white hover:bg-red-700" : "btn bg-amber-500 text-white hover:bg-amber-600"}
          >
            {busy && <Spinner className="h-4 w-4" />}
            {mode === "BAN" ? `${BAN_DURATIONS[selectedIdx].label} Ban Uygula` : "Uyarı Gönder"}
          </button>
        </div>
      </form>
    </Modal>
  );
}
