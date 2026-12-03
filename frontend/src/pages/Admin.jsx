import { lazy, Suspense, useCallback, useEffect, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import axios from "axios";
import { toast } from "sonner";
import { ArrowLeft, Inbox, LogOut, RefreshCcw, Trash2, Mail, Building2, Loader2, LayoutGrid, Rows3, Megaphone, PenLine, Type } from "lucide-react";
import { Logo } from "@/components/Logo";
import { FinderInsights } from "@/components/admin/FinderInsights";
import { TeamAccess } from "@/components/admin/TeamAccess";
import { CallbackRequests } from "@/components/admin/CallbackRequests";
import { BlogManager } from "@/components/admin/BlogManager";
import { Stat, StatGrid } from "@/components/admin/Stat";
// Lazy: the editor pulls in Quill, which touches `document` at import time (breaks build-time prerender).
const ContentEditor = lazy(() => import("@/components/admin/ContentEditor").then((m) => ({ default: m.ContentEditor })));
const ContentDashboard = lazy(() => import("@/components/admin/ContentEditor").then((m) => ({ default: m.ContentDashboard })));

const api = axios.create({ baseURL: process.env.REACT_APP_BACKEND_URL || "", withCredentials: true });

async function withRefresh(fn) {
  try {
    return await fn();
  } catch (e) {
    if (e.response?.status === 401) {
      await api.post("/api/auth/refresh");
      return fn();
    }
    throw e;
  }
}

const GoogleG = () => (
  <svg width="16" height="16" viewBox="0 0 48 48" aria-hidden="true">
    <path fill="#EA4335" d="M24 9.5c3.5 0 6.6 1.2 9.1 3.6l6.8-6.8C35.8 2.5 30.3 0 24 0 14.6 0 6.5 5.4 2.6 13.2l7.9 6.1C12.4 13.6 17.7 9.5 24 9.5z" />
    <path fill="#4285F4" d="M46.5 24.5c0-1.6-.1-3.1-.4-4.5H24v9h12.7c-.6 3-2.3 5.5-4.8 7.2l7.7 6C44 38.1 46.5 31.9 46.5 24.5z" />
    <path fill="#FBBC05" d="M10.5 28.7A14.5 14.5 0 0 1 9.5 24c0-1.6.3-3.2.8-4.7l-7.9-6.1A24 24 0 0 0 0 24c0 3.9.9 7.5 2.6 10.8l7.9-6.1z" />
    <path fill="#34A853" d="M24 48c6.3 0 11.7-2.1 15.6-5.7l-7.7-6c-2.1 1.4-4.8 2.3-7.9 2.3-6.3 0-11.6-4.1-13.5-9.9l-7.9 6.1C6.5 42.6 14.6 48 24 48z" />
  </svg>
);

const startGoogleSignIn = () => {
  window.location.href = "/api/auth/google/start";
};

const AUTH_ERRORS = {
  not_allowed: "That Google account is not authorised for the Lead Inbox.",
  cancelled: "Google sign-in was cancelled.",
  bad_state: "Sign-in session expired. Please try again.",
  not_configured: "Google sign-in is not set up yet.",
  unreachable: "Could not reach Google. Please try again.",
  failed: "Google sign-in failed. Please try again.",
};

const LoginCard = ({ googleError = "" }) => {
  return (
    <div className="flex min-h-screen items-center justify-center px-6" data-testid="admin-login-page">
      <div className="w-full max-w-sm">
        <div className="flex items-center gap-3">
          <Logo size={34} />
          <div>
            <div className="font-display text-lg font-bold leading-none">Lead Inbox</div>
            <div className="mt-1 text-xs text-dim">Vertical Infinity — admin access</div>
          </div>
        </div>
        <div className="mt-8 space-y-4 rounded-2xl border border-white/10 bg-surface p-7">
          <p className="text-sm text-dim">Sign in with the authorised Google account to continue.</p>
          <button
            type="button"
            onClick={startGoogleSignIn}
            className="flex w-full items-center justify-center gap-2.5 rounded-full border border-white/15 px-5 py-3 text-sm font-semibold text-white transition-colors duration-300 hover:border-crimson"
            data-testid="admin-google-signin-btn"
          >
            <GoogleG /> Sign in with Google
          </button>
          {googleError && (
            <p className="text-xs text-crimson" role="alert" data-testid="admin-google-error">{googleError}</p>
          )}
        </div>
        <a href="/" className="mt-6 flex items-center gap-2 text-xs text-dim transition-colors duration-300 hover:text-white" data-testid="admin-back-link">
          <ArrowLeft size={13} /> Back to site
        </a>
      </div>
    </div>
  );
};

const STATUS_META = {
  new: { label: "New", cls: "border-crimson/40 bg-crimson/10 text-crimson" },
  contacted: { label: "Contacted", cls: "border-amber-500/40 bg-amber-500/10 text-amber-500" },
  closed: { label: "Closed", cls: "border-white/15 bg-white/5 text-dim" },
};

const LeadCard = ({ lead, onDelete, onStatus }) => (
  <article className="rounded-2xl border border-white/10 bg-surface p-6 transition-colors duration-300 hover:border-white/20" data-testid={`lead-card-${lead.id}`}>
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div>
        <div className="flex items-center gap-2.5">
          <span className="font-display text-base font-bold">{lead.name}</span>
          <span
            className={`rounded-full border px-2.5 py-0.5 text-[10px] font-semibold uppercase tracking-wider ${STATUS_META[lead.status || "new"].cls}`}
            data-testid={`lead-status-badge-${lead.id}`}
          >
            {STATUS_META[lead.status || "new"].label}
          </span>
        </div>
        <div className="mt-1.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-dim">
          <a href={`mailto:${lead.email}`} className="flex items-center gap-1.5 transition-colors duration-300 hover:text-crimson" data-testid={`lead-email-${lead.id}`}>
            <Mail size={12} /> {lead.email}
          </a>
          {lead.company && (
            <span className="flex items-center gap-1.5"><Building2 size={12} /> {lead.company}</span>
          )}
        </div>
      </div>
      <div className="flex items-center gap-2">
        <span className="rounded-full border border-white/10 bg-elevated px-3 py-1 text-xs font-semibold text-white">{lead.topic}</span>
        <button
          onClick={() => onDelete(lead.id)}
          className="flex h-8 w-8 items-center justify-center rounded-full border border-white/10 text-dim transition-colors duration-300 hover:border-crimson hover:text-crimson"
          aria-label="Delete enquiry"
          data-testid={`lead-delete-${lead.id}`}
        >
          <Trash2 size={14} />
        </button>
      </div>
    </div>
    <p className="mt-4 border-t border-white/10 pt-4 text-sm leading-relaxed text-white/85">{lead.message}</p>
    <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
      <span className="text-xs text-dim">{new Date(lead.created_at).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" })}</span>
      <div className="flex overflow-hidden rounded-full border border-white/10" data-testid={`lead-status-control-${lead.id}`}>
        {Object.entries(STATUS_META).map(([key, meta]) => (
          <button
            key={key}
            onClick={() => onStatus(lead.id, key)}
            className={`px-3.5 py-1.5 text-xs font-semibold transition-colors duration-300 ${
              (lead.status || "new") === key ? "bg-white text-ink" : "text-dim hover:text-white"
            }`}
            data-testid={`lead-status-${key}-${lead.id}`}
          >
            {meta.label}
          </button>
        ))}
      </div>
    </div>
  </article>
);

const fmtDate = (iso) => new Date(iso).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" });

const LeadGrid = ({ leads, onDelete, onStatus }) => (
  <div className="mt-8 overflow-x-auto rounded-2xl border border-white/10 bg-surface" data-testid="lead-grid">
    <table className="w-full min-w-[960px] border-collapse text-left text-sm">
      <thead>
        <tr className="border-b border-white/10 text-[11px] uppercase tracking-widest text-dim">
          {["Received", "Name", "Email", "Company", "Topic", "Message", "Status", ""].map((h) => (
            <th key={h || "actions"} className="whitespace-nowrap bg-elevated px-4 py-3 font-semibold">{h}</th>
          ))}
        </tr>
      </thead>
      <tbody>
        {leads.map((lead) => (
          <tr key={lead.id} className="border-b border-white/5 align-top transition-colors duration-300 last:border-0 hover:bg-white/[0.03]" data-testid={`lead-row-${lead.id}`}>
            <td className="whitespace-nowrap px-4 py-3 text-xs text-dim">{fmtDate(lead.created_at)}</td>
            <td className="whitespace-nowrap px-4 py-3 font-semibold">{lead.name}</td>
            <td className="px-4 py-3">
              <a href={`mailto:${lead.email}`} className="text-white/85 underline decoration-white/20 underline-offset-4 transition-colors duration-300 hover:text-crimson">{lead.email}</a>
            </td>
            <td className="px-4 py-3 text-white/85">{lead.company || "-"}</td>
            <td className="whitespace-nowrap px-4 py-3">
              <span className="rounded-full border border-white/10 bg-elevated px-2.5 py-1 text-xs font-semibold">{lead.topic}</span>
            </td>
            <td className="max-w-[320px] px-4 py-3 text-white/85" title={lead.message}>
              <span className="line-clamp-2">{lead.message}</span>
            </td>
            <td className="px-4 py-3">
              <select
                value={lead.status || "new"}
                onChange={(e) => onStatus(lead.id, e.target.value)}
                className={`rounded-full border bg-transparent px-3 py-1 text-xs font-semibold outline-none ${STATUS_META[lead.status || "new"].cls}`}
                aria-label={`Status for ${lead.name}`}
                data-testid={`lead-status-select-${lead.id}`}
              >
                {Object.entries(STATUS_META).map(([key, meta]) => (
                  <option key={key} value={key} className="bg-ink text-white">{meta.label}</option>
                ))}
              </select>
            </td>
            <td className="px-4 py-3 text-right">
              <button
                onClick={() => onDelete(lead.id)}
                className="inline-flex h-8 w-8 items-center justify-center rounded-full border border-white/10 text-dim transition-colors duration-300 hover:border-crimson hover:text-crimson"
                aria-label="Delete enquiry"
                data-testid={`lead-grid-delete-${lead.id}`}
              >
                <Trash2 size={14} />
              </button>
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  </div>
);

export default function Admin() {
  const [user, setUser] = useState(null);
  const [leads, setLeads] = useState([]);
  const [loading, setLoading] = useState(false);
  const [filter, setFilter] = useState("all");
  const [googleError, setGoogleError] = useState("");
  const [view, setViewState] = useState(() => {
    try { return window.localStorage.getItem("leadView") === "cards" ? "cards" : "grid"; } catch { return "grid"; }
  });
  const setView = (v) => {
    setViewState(v);
    try { window.localStorage.setItem("leadView", v); } catch { /* ignore */ }
  };
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const section = pathname.startsWith("/admin/blogs") ? "blogs" : pathname.startsWith("/admin/content") ? "content" : "marketing";
  const [callbacks, setCallbacks] = useState(null);

  const loadLeads = useCallback(async () => {
    setLoading(true);
    try {
      const { data } = await withRefresh(() => api.get("/api/contact"));
      setLeads(data);
    } catch {
      toast.error("Could not load enquiries.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    document.title = "Lead Inbox — Vertical Infinity";
    const robots = document.createElement("meta");
    robots.name = "robots";
    robots.content = "noindex, nofollow";
    document.head.appendChild(robots);
    const authError = new URLSearchParams(window.location.search).get("auth_error");
    if (authError) {
      setGoogleError(AUTH_ERRORS[authError] || AUTH_ERRORS.failed);
      setUser(false);
      navigate("/admin", { replace: true });
    } else {
      (async () => {
        try {
          const { data } = await withRefresh(() => api.get("/api/auth/me"));
          setUser(data);
        } catch {
          setUser(false);
        }
      })();
    }
    return () => robots.remove();
  }, [navigate]);

  useEffect(() => {
    if (user) loadLeads();
  }, [user, loadLeads]);

  // Count for the Marketing dashboard (the list itself is shown by CallbackRequests below).
  useEffect(() => {
    if (!user) return;
    withRefresh(() => api.get("/api/admin/callbacks")).then(({ data }) => setCallbacks(Array.isArray(data) ? data : [])).catch(() => setCallbacks([]));
  }, [user]);

  useEffect(() => {
    document.title = `${{ blogs: "Blogs", content: "Content", marketing: "Marketing" }[section]} | Admin | Vertical Infinity`;
  }, [section]);

  const logout = async () => {
    await api.post("/api/auth/logout");
    setUser(false);
    setLeads([]);
  };

  const deleteLead = async (id) => {
    try {
      await withRefresh(() => api.delete(`/api/contact/${id}`));
      setLeads((prev) => prev.filter((l) => l.id !== id));
      toast.success("Enquiry deleted.");
    } catch {
      toast.error("Could not delete enquiry.");
    }
  };

  const setStatus = async (id, status) => {
    const prev = leads;
    setLeads((ls) => ls.map((l) => (l.id === id ? { ...l, status } : l)));
    try {
      await withRefresh(() => api.patch(`/api/contact/${id}/status`, { status }));
      toast.success(`Marked as ${status}.`);
    } catch {
      setLeads(prev);
      toast.error("Could not update status.");
    }
  };

  const filtered = filter === "all" ? leads : leads.filter((l) => (l.status || "new") === filter);
  const countOf = (s) => leads.filter((l) => (l.status || "new") === s).length;
  const weekAgo = Date.now() - 7 * 24 * 60 * 60 * 1000;
  const lastWeek = leads.filter((l) => new Date(l.created_at).getTime() >= weekAgo).length;
  const callbacksWeek = (callbacks || []).filter((r) => new Date(r.created_at).getTime() >= weekAgo).length;

  if (user === null) {
    return (
      <div className="flex min-h-screen items-center justify-center" data-testid="admin-loading">
        <Loader2 size={22} className="animate-spin text-dim" />
      </div>
    );
  }

  if (user === false) return <LoginCard googleError={googleError} />;

  return (
    <div className="min-h-screen pb-24" data-testid="admin-inbox-page">
      <header className="sticky top-0 z-40 border-b border-white/10 bg-black/60 backdrop-blur-xl">
        <div className="container-x flex h-[68px] items-center justify-between">
          <a href="/" className="flex items-center gap-2.5" data-testid="admin-brand-link">
            <Logo size={28} />
            <span className="font-display text-[15px] font-bold tracking-tight">Admin</span>
          </a>
          <div className="flex items-center gap-3">
            <span className="hidden text-xs text-dim sm:block">{user.email}</span>
            {section === "marketing" && <button
              onClick={loadLeads}
              className="flex h-9 w-9 items-center justify-center rounded-full border border-white/10 text-dim transition-colors duration-300 hover:border-crimson hover:text-white"
              aria-label="Refresh"
              data-testid="admin-refresh-btn"
            >
              <RefreshCcw size={15} className={loading ? "animate-spin" : ""} />
            </button>}
            <button
              onClick={logout}
              className="flex items-center gap-2 rounded-full border border-white/15 px-4 py-2 text-sm font-semibold transition-colors duration-300 hover:border-crimson"
              data-testid="admin-logout-btn"
            >
              <LogOut size={14} /> Sign out
            </button>
          </div>
        </div>
        <nav className="container-x flex gap-1 border-t border-white/5" aria-label="Admin sections" data-testid="admin-sections">
          {[["marketing", "/admin", "Marketing", Megaphone], ["blogs", "/admin/blogs", "Blogs", PenLine], ["content", "/admin/content", "Content", Type]].map(([key, to, label, Icon]) => (
            <Link
              key={key}
              to={to}
              aria-current={section === key ? "page" : undefined}
              className={`-mb-px flex items-center gap-2 border-b-2 px-4 py-3 text-sm font-semibold transition-colors duration-300 ${
                section === key ? "border-crimson text-white" : "border-transparent text-dim hover:text-white"
              }`}
              data-testid={`admin-section-${key}`}
            >
              <Icon size={15} /> {label}
            </Link>
          ))}
        </nav>
      </header>

      <main className="container-x pt-12">
        {section === "blogs" ? (
          <BlogManager api={api} withRefresh={withRefresh} />
        ) : section === "content" ? (
          <Suspense fallback={<div className="flex items-center gap-2 text-sm text-dim" data-testid="admin-content-loading"><Loader2 size={14} className="animate-spin" /> Loading editor…</div>}>
            <ContentDashboard />
            <ContentEditor api={api} withRefresh={withRefresh} />
          </Suspense>
        ) : (
        <>
        <div data-testid="marketing-dashboard">
          <span className="overline">Marketing</span>
          <h1 className="mt-4 font-display text-4xl font-extrabold tracking-tight sm:text-5xl">Dashboard</h1>
          <StatGrid className="mt-8">
            <Stat label="Enquiries" value={leads.length} sub="All time" testId="mkt-stat-total" />
            <Stat label="New" value={countOf("new")} sub="Need a reply" accent testId="mkt-stat-new" />
            <Stat label="Contacted" value={countOf("contacted")} sub="In conversation" testId="mkt-stat-contacted" />
            <Stat label="Closed" value={countOf("closed")} sub="Done" testId="mkt-stat-closed" />
            <Stat label="Last 7 days" value={lastWeek} sub="New enquiries" testId="mkt-stat-week" />
            <Stat label="Consult requests" value={callbacks === null ? "-" : callbacks.length} sub={callbacks === null ? "" : `${callbacksWeek} in the last 7 days`} testId="mkt-stat-callbacks" />
          </StatGrid>
        </div>

        <div className="mt-16 flex items-end justify-between">
          <div>
            <span className="overline">We are always listening</span>
            <h2 className="mt-3 font-display text-3xl font-extrabold tracking-tight">Enquiries</h2>
          </div>
          <span className="rounded-full border border-white/10 bg-surface px-4 py-1.5 text-xs text-dim" data-testid="admin-lead-count">
            {leads.length} {leads.length === 1 ? "lead" : "leads"}
          </span>
        </div>

        <div className="mt-8 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-2" data-testid="admin-status-filters">
          {[
            ["all", "All"],
            ["new", "New"],
            ["contacted", "Contacted"],
            ["closed", "Closed"],
          ].map(([key, label]) => (
            <button
              key={key}
              onClick={() => setFilter(key)}
              className={`rounded-full border px-4 py-1.5 text-xs font-semibold transition-colors duration-300 ${
                filter === key ? "border-crimson bg-crimson text-cwhite" : "border-white/15 text-dim hover:border-crimson hover:text-white"
              }`}
              data-testid={`admin-filter-${key}`}
            >
              {label} · {key === "all" ? leads.length : countOf(key)}
            </button>
          ))}
        </div>
        <div className="flex overflow-hidden rounded-full border border-white/10" role="group" aria-label="Enquiry view" data-testid="admin-view-toggle">
          {[["grid", "Grid", LayoutGrid], ["cards", "Cards", Rows3]].map(([key, label, Icon]) => (
            <button
              key={key}
              onClick={() => setView(key)}
              aria-pressed={view === key}
              className={`flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold transition-colors duration-300 ${
                view === key ? "bg-white text-ink" : "text-dim hover:text-white"
              }`}
              data-testid={`admin-view-${key}`}
            >
              <Icon size={13} /> {label}
            </button>
          ))}
        </div>
        </div>

        {loading && leads.length === 0 ? (
          <div className="mt-16 flex justify-center"><Loader2 size={22} className="animate-spin text-dim" /></div>
        ) : filtered.length === 0 ? (
          <div className="mt-16 flex flex-col items-center gap-4 rounded-2xl border border-dashed border-white/15 py-20 text-center" data-testid="admin-empty-state">
            <Inbox size={32} className="text-dim" strokeWidth={1.4} />
            <p className="text-sm text-dim">
              {leads.length === 0
                ? "No enquiries yet. They'll land here the moment someone reaches out."
                : `No ${filter} enquiries right now.`}
            </p>
          </div>
        ) : view === "grid" ? (
          <LeadGrid leads={filtered} onDelete={deleteLead} onStatus={setStatus} />
        ) : (
          <div className="mt-8 grid gap-4 lg:grid-cols-2">
            {filtered.map((lead) => (
              <LeadCard key={lead.id} lead={lead} onDelete={deleteLead} onStatus={setStatus} />
            ))}
          </div>
        )}

        <CallbackRequests api={api} withRefresh={withRefresh} />
        <FinderInsights api={api} withRefresh={withRefresh} />
        <TeamAccess api={api} withRefresh={withRefresh} currentEmail={user.email} />
        </>
        )}
      </main>
    </div>
  );
}
