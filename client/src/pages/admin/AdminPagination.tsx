import { ChevronLeft, ChevronRight } from "lucide-react";

interface Props {
  page: number;
  pages: number;
  total: number;
  onChange: (page: number) => void;
}

// Page numbers to show: always the first and last page, plus a window around the current one.
function visiblePages(page: number, pages: number): (number | "gap")[] {
  const out: (number | "gap")[] = [];
  for (let p = 1; p <= pages; p++) {
    if (p === 1 || p === pages || Math.abs(p - page) <= 1) {
      out.push(p);
    } else if (out[out.length - 1] !== "gap") {
      out.push("gap");
    }
  }
  return out;
}

export default function AdminPagination({ page, pages, total, onChange }: Props) {
  if (pages <= 1) return null;

  const go = (p: number) => {
    onChange(p);
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  return (
    <nav className="flex flex-wrap items-center justify-between gap-3 pt-2">
      <span className="text-xs text-slate-500 dark:text-slate-400">
        Toplam {total} kayıt · Sayfa {page} / {pages}
      </span>
      <div className="flex items-center gap-1">
        <button
          type="button"
          className="btn-secondary btn-sm h-9"
          disabled={page <= 1}
          onClick={() => go(page - 1)}
          aria-label="Önceki sayfa"
        >
          <ChevronLeft size={16} /> Önceki
        </button>
        {visiblePages(page, pages).map((p, i) =>
          p === "gap" ? (
            <span key={`gap-${i}`} className="px-1 text-sm text-slate-400">
              …
            </span>
          ) : (
            <button
              key={p}
              type="button"
              onClick={() => go(p)}
              aria-current={p === page ? "page" : undefined}
              className={`h-9 min-w-9 rounded-lg px-2 text-sm font-semibold ${
                p === page
                  ? "bg-brand-600 text-white"
                  : "text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800"
              }`}
            >
              {p}
            </button>
          )
        )}
        <button
          type="button"
          className="btn-secondary btn-sm h-9"
          disabled={page >= pages}
          onClick={() => go(page + 1)}
          aria-label="Sonraki sayfa"
        >
          Sonraki <ChevronRight size={16} />
        </button>
      </div>
    </nav>
  );
}
