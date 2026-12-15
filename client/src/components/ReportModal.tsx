import { FormEvent, useState } from "react";
import { Flag } from "lucide-react";
import toast from "react-hot-toast";
import { api } from "../api";
import { Field, Modal, Spinner } from "./ui";

const LISTING_REASONS = [
  "Yanıltıcı veya sahte ilan",
  "Yasaklı / uygunsuz içerik",
  "Dolandırıcılık şüphesi",
  "Hatalı fiyat veya konum bilgisi",
  "Spam / mükerrer ilan",
  "Diğer",
];

const MESSAGE_REASONS = [
  "Hakaret / küfür / taciz",
  "Dolandırıcılık girişimi",
  "Spam veya reklam",
  "Yasaklı içerik paylaşımı",
  "Diğer",
];

export default function ReportModal({
  open,
  onClose,
  targetType,
  listingId,
  messageId,
  previewText,
}: {
  open: boolean;
  onClose: () => void;
  targetType: "LISTING" | "MESSAGE";
  listingId?: number;
  messageId?: number;
  previewText?: string;
}) {
  const presets = targetType === "LISTING" ? LISTING_REASONS : MESSAGE_REASONS;
  const [reason, setReason] = useState(presets[0]);
  const [details, setDetails] = useState("");
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      await api("/reports", {
        method: "POST",
        body: {
          targetType,
          listingId,
          messageId,
          reason,
          details: details.trim() || undefined,
        },
      });
      toast.success("Şikayetiniz moderasyon ekibine iletildi.");
      setDetails("");
      onClose();
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={
        <span className="flex items-center gap-2">
          <Flag size={16} className="text-red-500" />
          {targetType === "LISTING" ? "İlanı Bildir / Şikayet Et" : "Mesajı Bildir / Şikayet Et"}
        </span>
      }
    >
      <form onSubmit={submit} className="space-y-4 p-5">
        {previewText && (
          <div className="rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs text-slate-600 dark:border-slate-800 dark:bg-slate-800/50 dark:text-slate-300">
            <span className="font-semibold text-slate-700 dark:text-slate-200">Bildirilen içerik: </span>
            <span className="line-clamp-3">{previewText}</span>
          </div>
        )}

        <Field label="Şikayet Sebebi">
          <div className="flex flex-wrap gap-2">
            {presets.map((p) => (
              <button
                key={p}
                type="button"
                onClick={() => setReason(p)}
                className={`rounded-xl border px-3 py-1.5 text-xs font-medium transition ${
                  reason === p
                    ? "border-red-500 bg-red-50 text-red-700 dark:border-red-500/70 dark:bg-red-950/40 dark:text-red-300"
                    : "border-slate-200 bg-white text-slate-600 hover:border-slate-300 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300"
                }`}
              >
                {p}
              </button>
            ))}
          </div>
        </Field>

        <Field label="Ek Açıklama (isteğe bağlı)">
          <textarea
            className="input min-h-[88px] resize-none"
            maxLength={1500}
            placeholder="Moderasyon ekibine yardımcı olacak detayları yazabilirsiniz..."
            value={details}
            onChange={(e) => setDetails(e.target.value)}
          />
        </Field>

        <div className="flex justify-end gap-2 pt-1">
          <button type="button" onClick={onClose} className="btn-secondary">
            Vazgeç
          </button>
          <button type="submit" disabled={busy} className="btn-danger">
            {busy ? <Spinner className="h-4 w-4" /> : <Flag size={15} />}
            Şikayeti Gönder
          </button>
        </div>
      </form>
    </Modal>
  );
}
