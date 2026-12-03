// Small dashboard tiles shared by the Marketing and Blogs admin pages.
export function StatGrid({ children, className = "" }) {
  return <div className={`grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6 ${className}`}>{children}</div>;
}

export function Stat({ label, value, sub, accent = false, testId }) {
  return (
    <div className="rounded-2xl border border-white/10 bg-surface p-5" data-testid={testId}>
      <div className="text-[11px] font-semibold uppercase tracking-[0.15em] text-dim">{label}</div>
      <div className={`mt-2 font-display text-3xl font-extrabold tracking-tight ${accent && value > 0 ? "text-crimson" : ""}`}>{value}</div>
      {sub ? <div className="mt-1 truncate text-xs text-dim">{sub}</div> : null}
    </div>
  );
}
