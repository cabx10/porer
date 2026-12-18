import { useLang } from "../i18n";

export default function LangSwitch() {
  const { lang, setLang } = useLang();
  return (
    <div className="flex shrink-0 rounded-lg bg-slate-100 dark:bg-slate-800 p-0.5 text-xs font-semibold">
      {(["tr", "en"] as const).map((l) => (
        <button
          key={l}
          type="button"
          onClick={() => setLang(l)}
          className={`rounded-md px-2 py-1 uppercase transition ${
            lang === l
              ? "bg-white dark:bg-slate-900 text-brand-800 dark:text-brand-200 shadow-sm"
              : "text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-100"
          }`}
        >
          {l}
        </button>
      ))}
    </div>
  );
}
