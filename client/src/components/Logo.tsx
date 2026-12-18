import { useT } from "../i18n";

/** The Mavi Site app icon (house and key on a white tile), from public/brand. */
export function LogoMark({ className = "h-10 w-10" }: { className?: string }) {
  return (
    <img
      src="/brand/icon-192.png"
      alt="Mavi Site"
      width={192}
      height={192}
      className={`shrink-0 rounded-xl bg-white shadow-sm ring-1 ring-slate-200/80 dark:ring-white/10 ${className}`}
    />
  );
}

/** Mark + "Mavi Site" wordmark. `onDark` is for dark surfaces such as the footer. */
export default function Logo({
  onDark = false,
  showTagline = true,
  taglineBreakpoint = "sm",
}: {
  onDark?: boolean;
  showTagline?: boolean;
  taglineBreakpoint?: "always" | "sm" | "md" | "lg" | "xl";
}) {
  const t = useT();
  const taglineVisibility =
    taglineBreakpoint === "always"
      ? "block"
      : taglineBreakpoint === "xl"
        ? "hidden xl:block"
        : taglineBreakpoint === "lg"
          ? "hidden lg:block"
          : taglineBreakpoint === "md"
            ? "hidden md:block"
            : "hidden sm:block";
  return (
    <span className="inline-flex shrink-0 items-center gap-2 sm:gap-2.5">
      <LogoMark className="h-9 w-9 sm:h-10 sm:w-10" />
      <span className="leading-tight">
        <span className="block whitespace-nowrap text-base font-extrabold tracking-tight sm:text-[17px]">
          <span className={onDark ? "text-white" : "text-brand-700 dark:text-white"}>Mavi</span>{" "}
          <span className={onDark ? "text-brand-300" : "text-brand-500 dark:text-brand-300"}>Site</span>
        </span>
        {showTagline && (
          <span className={`${taglineVisibility} whitespace-nowrap text-[11px] font-medium ${onDark ? "text-brand-200" : "text-slate-500 dark:text-slate-400"}`}>{t("brand.tagline")}</span>
        )}
      </span>
    </span>
  );
}
