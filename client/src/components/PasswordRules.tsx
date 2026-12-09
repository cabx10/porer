import { Check, Circle } from "lucide-react";
import { useT } from "../i18n";
import { checkPasswordRules } from "../lib/validate";

/** Live checklist of the password rules (same rules the server enforces). */
export default function PasswordRules({ password }: { password: string }) {
  const t = useT();
  const checks = checkPasswordRules(password);
  const rules: { key: keyof typeof checks; label: string }[] = [
    { key: "length", label: t("auth.pw.length") },
    { key: "upper", label: t("auth.pw.upper") },
    { key: "lower", label: t("auth.pw.lower") },
    { key: "digit", label: t("auth.pw.digit") },
    { key: "special", label: t("auth.pw.special") },
  ];

  return (
    <ul className="mt-2 grid grid-cols-1 gap-1 rounded-xl bg-slate-50 p-2.5 text-xs dark:bg-slate-800/60">
      {rules.map(({ key, label }) => {
        const ok = checks[key];
        return (
          <li
            key={key}
            className={`flex items-center gap-1.5 transition-colors ${
              ok ? "font-medium text-emerald-600 dark:text-emerald-400" : "text-slate-500 dark:text-slate-400"
            }`}
          >
            {ok ? <Check size={13} className="shrink-0" /> : <Circle size={12} className="shrink-0 opacity-60" />}
            <span>{label}</span>
          </li>
        );
      })}
    </ul>
  );
}
