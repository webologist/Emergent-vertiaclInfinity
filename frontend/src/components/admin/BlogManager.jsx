import { lazy, Suspense, useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { Stat, StatGrid } from "@/components/admin/Stat";
import { toHtml } from "@/data/blog";
// Lazy: the editor pulls in Quill, which touches `document` at import time (breaks build-time prerender).
const RichText = lazy(() => import("@/components/admin/RichText"));
const RICH = ["client_intro", "issue", "solution", "results", "tradeoffs"];
import { ArrowLeft, ExternalLink, Eye, Loader2, Pencil, Plus, Sparkles, Trash2, Upload, X } from "lucide-react";

const fmt = (iso) => (iso ? new Date(iso).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" }) : "-");
const tzName = () => {
  try { return Intl.DateTimeFormat().resolvedOptions().timeZone; } catch { return "your local time zone"; }
};

const STATE_META = {
  live: { label: "Live", cls: "border-emerald-500/40 bg-emerald-500/10 text-emerald-500" },
  scheduled: { label: "Scheduled", cls: "border-amber-500/40 bg-amber-500/10 text-amber-500" },
  draft: { label: "Draft", cls: "border-white/15 bg-white/5 text-dim" },
};

const EMPTY = {
  slug: "", mode: "draft", schedule: "", noindex: false,
  title: "", highlight: "", subtitle: "", labels: "", industry: "", industry_note: "", year: "",
  cover_image: "", cover_alt: "", cover_caption: "",
  client_intro: "", issue: "", issue_points: "", issue_note: "", solution: "", results: "", tradeoffs: "",
  lessons: "", testimonial_quote: "", testimonial_by: "", disclosure: "", tags: "",
  cta_heading: "", cta_sub: "", meta_title: "", meta_description: "",
};

// <input type="datetime-local"> wants local "YYYY-MM-DDTHH:mm".
const toLocalInput = (iso) => {
  if (!iso) return "";
  const d = new Date(iso);
  const p = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
};

const lines = (s) => s.split("\n").map((x) => x.trim()).filter(Boolean);
const commas = (s) => s.split(",").map((x) => x.trim()).filter(Boolean);

function toForm(doc) {
  const f = { ...EMPTY };
  Object.keys(EMPTY).forEach((k) => {
    if (typeof doc[k] === "string") f[k] = RICH.includes(k) ? toHtml(doc[k]) : doc[k];
  });
  f.noindex = !!doc.noindex;
  f.labels = (doc.labels || []).join(", ");
  f.tags = (doc.tags || []).join(", ");
  f.issue_points = (doc.issue_points || []).join("\n");
  f.lessons = (doc.lessons || []).join("\n");
  if (doc.status !== "published") f.mode = "draft";
  else if (doc.publish_at) { f.mode = "schedule"; f.schedule = toLocalInput(doc.publish_at); }
  else f.mode = "now";
  return f;
}

function toPayload(f) {
  const { mode, schedule, labels, tags, issue_points, lessons, ...rest } = f;
  let status = "draft";
  let publish_at = null;
  if (mode === "now") status = "published";
  if (mode === "schedule") {
    status = "published";
    publish_at = new Date(schedule).toISOString();
  }
  return { ...rest, labels: commas(labels), tags: commas(tags), issue_points: lines(issue_points), lessons: lines(lessons), status, publish_at };
}

const inputCls = "w-full rounded-xl border border-white/15 bg-transparent px-4 py-2.5 text-sm outline-none transition-colors duration-300 placeholder:text-dim/60 focus:border-crimson";

function Field({ label, hint, children }) {
  return (
    <label className="block">
      <span className="text-xs font-semibold uppercase tracking-[0.15em] text-dim">{label}</span>
      {children}
      {hint && <span className="mt-1.5 block text-xs text-dim">{hint}</span>}
    </label>
  );
}

function Group({ title, note, children }) {
  return (
    <fieldset className="rounded-2xl border border-white/10 bg-surface p-6 md:p-7">
      <legend className="px-2 font-display text-lg font-bold tracking-tight">{title}</legend>
      {note && <p className="-mt-1 mb-5 text-xs text-dim">{note}</p>}
      <div className="grid gap-5 md:grid-cols-2">{children}</div>
    </fieldset>
  );
}

function BlogEditor({ api, withRefresh, initial, onClose, onSaved }) {
  const [form, setForm] = useState(initial?.form || EMPTY);
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [suggesting, setSuggesting] = useState(false);
  const fileRef = useRef(null);
  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.type === "checkbox" ? e.target.checked : e.target.value }));

  const input = (k, props = {}) => <input className={`${inputCls} mt-2`} value={form[k]} onChange={set(k)} data-testid={`blog-field-${k}`} {...props} />;
  const rich = (k) => (
    <Suspense fallback={<div className="mt-2 h-40 animate-pulse rounded-xl border border-white/10" />}>
      <RichText value={form[k]} onChange={(v) => setForm((f) => ({ ...f, [k]: v }))} testId={`blog-field-${k}`} />
    </Suspense>
  );
  const area = (k, rows = 4, props = {}) => <textarea className={`${inputCls} mt-2 leading-relaxed`} rows={rows} value={form[k]} onChange={set(k)} data-testid={`blog-field-${k}`} {...props} />;

  const upload = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setUploading(true);
    try {
      const data = new FormData();
      data.append("file", file);
      const res = await withRefresh(() => api.post("/api/uploads/image", data, { headers: { "Content-Type": "multipart/form-data" } }));
      setForm((f) => ({ ...f, cover_image: res.data.url }));
      toast.success("Image uploaded. Save the post to keep it.");
    } catch (err) {
      const d = err.response?.data?.detail;
      toast.error(typeof d === "string" ? d : "Could not upload the image.");
    } finally {
      setUploading(false);
    }
  };

  // Builds a search title, description and #tags from the post's own content. Only empty fields are filled
  // unless "overwrite" is true. Nothing is saved until you press Save post.
  const autoFill = async (overwrite) => {
    setSuggesting(true);
    try {
      const res = await withRefresh(() => api.post("/api/admin/blog/suggest-seo", toPayload({ ...form, mode: "draft" })));
      const s = res.data;
      setForm((f) => ({
        ...f,
        meta_title: overwrite || !f.meta_title.trim() ? s.meta_title : f.meta_title,
        meta_description: overwrite || !f.meta_description.trim() ? s.meta_description : f.meta_description,
        tags: overwrite || !f.tags.trim() ? (s.tags || []).join(", ") : f.tags,
      }));
      toast.success(s.meta_title || s.meta_description || (s.tags || []).length ? "Filled from the content. Review, then save." : "Add a title or some text first.");
    } catch (err) {
      toast.error("Could not generate suggestions.");
    } finally {
      setSuggesting(false);
    }
  };

  // Pressing Save asks whether to publish or keep as a draft; the answer is applied to this save.
  const [ask, setAsk] = useState(false);
  const save = (e) => {
    e.preventDefault();
    if (form.mode === "schedule" && !form.schedule) {
      toast.error("Pick the date and time to publish.");
      return;
    }
    setAsk(true);
  };
  const saveAs = async (mode) => {
    setAsk(false);
    setSaving(true);
    try {
      const payload = toPayload({ ...form, mode });
      const res = await withRefresh(() =>
        initial?.id ? api.put(`/api/admin/blog/${initial.id}`, payload) : api.post("/api/admin/blog", payload),
      );
      setForm((f) => ({ ...f, mode }));
      const state = res.data.state;
      const base = state === "live" ? "Saved. The post is live." : state === "scheduled" ? `Saved. Goes live ${fmt(res.data.publish_at)}.` : "Saved as draft.";
      const generated = !form.tags.trim() && (res.data.tags || []).length > 0;
      toast.success(generated ? `${base} Tags generated: ${res.data.tags.map((t) => `#${t}`).join(" ")}. Edit the post to change them.` : base);
      onSaved();
    } catch (err) {
      const d = err.response?.data?.detail;
      const msg = Array.isArray(d) ? d.map((x) => `${(x.loc || []).slice(-1)[0]}: ${x.msg}`).join("; ") : d;
      toast.error(typeof msg === "string" && msg ? msg : "Could not save the post.");
    } finally {
      setSaving(false);
    }
  };

  const modes = [["draft", "Draft", "Not visible to the public"], ["now", "Publish now", "Live as soon as you save"], ["schedule", "Schedule", "Goes live at a time you choose"]];

  return (
    <form onSubmit={save} className="mt-8 flex flex-col gap-6" data-testid="blog-editor">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <button type="button" onClick={onClose} className="inline-flex items-center gap-2 text-sm text-dim transition-colors hover:text-white" data-testid="blog-editor-back">
          <ArrowLeft size={14} /> All posts
        </button>
        <div className="flex gap-3">
          <button type="button" onClick={onClose} className="rounded-full border border-white/15 px-5 py-2.5 text-sm font-semibold transition-colors hover:border-crimson">Cancel</button>
          <button type="submit" disabled={saving} className="inline-flex items-center gap-2 rounded-full bg-crimson px-6 py-2.5 text-sm font-semibold text-cwhite transition-colors hover:bg-white hover:text-ink disabled:opacity-60" data-testid="blog-save">
            {saving && <Loader2 size={14} className="animate-spin" />} Save post
          </button>
        </div>
      </div>

      {ask && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/60 p-4" role="dialog" aria-modal="true" data-testid="blog-save-dialog" onClick={() => setAsk(false)}>
          <div className="w-full max-w-md rounded-2xl border border-white/15 bg-elevated p-7" onClick={(e) => e.stopPropagation()}>
            <h3 className="font-display text-2xl font-extrabold tracking-tight">Publish or save as draft?</h3>
            <p className="mt-2 text-sm text-dim">
              {form.mode === "schedule" ? `You chose to schedule this post for ${fmt(new Date(form.schedule).toISOString())}.` : "Published posts are visible to everyone. A draft stays hidden until you publish it."}
            </p>
            <div className="mt-6 flex flex-col gap-3">
              {form.mode === "schedule" && (
                <button type="button" onClick={() => saveAs("schedule")} className="rounded-full bg-crimson px-5 py-2.5 text-sm font-semibold text-cwhite transition-colors hover:bg-white hover:text-ink" data-testid="blog-save-schedule">Schedule for {fmt(new Date(form.schedule).toISOString())}</button>
              )}
              <button type="button" onClick={() => saveAs("now")} className={`rounded-full px-5 py-2.5 text-sm font-semibold transition-colors ${form.mode === "schedule" ? "border border-white/15 hover:border-crimson" : "bg-crimson text-cwhite hover:bg-white hover:text-ink"}`} data-testid="blog-save-publish">Publish now</button>
              <button type="button" onClick={() => saveAs("draft")} className="rounded-full border border-white/15 px-5 py-2.5 text-sm font-semibold transition-colors hover:border-crimson" data-testid="blog-save-draft">Save as draft</button>
              <button type="button" onClick={() => setAsk(false)} className="px-5 py-2 text-sm text-dim transition-colors hover:text-white">Keep editing</button>
            </div>
          </div>
        </div>
      )}
      <p className="text-xs text-dim">Every field is optional. Anything you leave empty is not shown on the page, and its link in the index is hidden too.</p>

      <Group title="Publishing">
        <div className="md:col-span-2">
          <span className="text-xs font-semibold uppercase tracking-[0.15em] text-dim">When to publish</span>
          <div className="mt-2 grid gap-3 sm:grid-cols-3" role="radiogroup" aria-label="When to publish">
            {modes.map(([key, label, hint]) => (
              <button
                key={key}
                type="button"
                role="radio"
                aria-checked={form.mode === key}
                onClick={() => setForm((f) => ({ ...f, mode: key }))}
                className={`rounded-xl border px-4 py-3 text-left transition-colors duration-300 ${form.mode === key ? "border-crimson bg-crimson/10" : "border-white/15 hover:border-white/40"}`}
                data-testid={`blog-mode-${key}`}
              >
                <span className="block text-sm font-semibold">{label}</span>
                <span className="mt-0.5 block text-xs text-dim">{hint}</span>
              </button>
            ))}
          </div>
          {form.mode === "schedule" && (
            <div className="mt-4 max-w-sm">
              <Field label="Publish on" hint={`Time zone: ${tzName()}. The post stays hidden until then.`}>
                <input type="datetime-local" className={`${inputCls} mt-2`} value={form.schedule} onChange={set("schedule")} data-testid="blog-field-schedule" />
              </Field>
            </div>
          )}
        </div>
        <Field label="Page address (slug)" hint="Leave empty to build it from the title. The page will be at /blog/your-slug">{input("slug", { placeholder: "loan-approval-case-study" })}</Field>
        <label className="flex items-start gap-3 self-end rounded-xl border border-white/10 p-4 text-sm">
          <input type="checkbox" checked={form.noindex} onChange={set("noindex")} className="mt-0.5 h-4 w-4 accent-[#CE1F2E]" data-testid="blog-field-noindex" />
          <span>Hide from search engines<span className="mt-0.5 block text-xs text-dim">Adds a noindex tag. Use for confidential or unfinished posts.</span></span>
        </label>
      </Group>

      <Group title="Header">
        <div className="md:col-span-2"><Field label="Title">{input("title")}</Field></div>
        <Field label="Highlighted words" hint="Part of the title shown in red. Must match the title text.">{input("highlight")}</Field>
        <Field label="Tags above the title" hint="Comma separated, for example: Case study, Financial services, 2026">{input("labels")}</Field>
        <div className="md:col-span-2"><Field label="Subtitle">{area("subtitle", 2)}</Field></div>
        <Field label="Industry">{input("industry")}</Field>
        <Field label="Year">{input("year")}</Field>
        <div className="md:col-span-2"><Field label="Line under Industry">{input("industry_note")}</Field></div>
      </Group>

      <Group title="Image" note="Shown as a square beside the title.">
        <div className="md:col-span-2 flex flex-wrap items-center gap-5">
          <div className="flex h-28 w-28 shrink-0 items-center justify-center overflow-hidden rounded-xl border border-white/10 bg-elevated text-xs text-dim" data-testid="blog-image-preview">
            {form.cover_image ? <img src={form.cover_image} alt="" className="h-full w-full object-cover" /> : "No image"}
          </div>
          <div className="flex flex-wrap gap-2">
            <button type="button" onClick={() => fileRef.current?.click()} disabled={uploading} className="inline-flex items-center gap-2 rounded-full border border-white/15 px-4 py-2 text-xs font-semibold transition-colors hover:border-crimson disabled:opacity-60" data-testid="blog-upload-btn">
              {uploading ? <Loader2 size={13} className="animate-spin" /> : <Upload size={13} />} Upload image
            </button>
            {form.cover_image && (
              <button type="button" onClick={() => setForm((f) => ({ ...f, cover_image: "" }))} className="inline-flex items-center gap-2 rounded-full border border-white/15 px-4 py-2 text-xs font-semibold text-dim transition-colors hover:border-crimson hover:text-white">
                <X size={13} /> Remove
              </button>
            )}
            <input ref={fileRef} type="file" accept="image/png,image/jpeg,image/webp,image/gif,image/svg+xml" onChange={upload} className="hidden" data-testid="blog-upload-input" />
          </div>
        </div>
        <div className="md:col-span-2"><Field label="Or image address" hint="A full https:// link or a site path such as /blog/cover.jpg">{input("cover_image")}</Field></div>
        <Field label="Alt text" hint="Describes the image for screen readers">{input("cover_alt")}</Field>
        <Field label="Caption">{input("cover_caption")}</Field>
      </Group>

      <Group title="Story" note="Use the Style dropdown and toolbar for headings, fonts, sizes, colours, spacing, lists, quotes and links. The text is shown on the site in the standard article style.">
        <div className="md:col-span-2"><Field label="About the client">{rich("client_intro")}</Field></div>
        <div className="md:col-span-2"><Field label="The issue">{rich("issue")}</Field></div>
        <Field label="Issue points" hint="One per line, shown as bullets">{area("issue_points", 4)}</Field>
        <Field label="Issue highlight" hint="One short line shown with a red rule">{area("issue_note", 4)}</Field>
        <div className="md:col-span-2"><Field label="How we solved it">{rich("solution")}</Field></div>
        <div className="md:col-span-2"><Field label="Results">{rich("results")}</Field></div>
        <div className="md:col-span-2"><Field label="Challenges and trade-offs">{rich("tradeoffs")}</Field></div>
        <div className="md:col-span-2"><Field label="Lessons learnt" hint="One per line. Use “Bold lead | explanation” to make the first part bold.">{area("lessons", 5)}</Field></div>
      </Group>

      <Group title="Quote and notes">
        <div className="md:col-span-2"><Field label="Client quote">{area("testimonial_quote", 3)}</Field></div>
        <div className="md:col-span-2"><Field label="Quote attribution" hint="For example: Head of Credit Operations, a mid-size lender">{input("testimonial_by")}</Field></div>
        <div className="md:col-span-2"><Field label="Footnote" hint="Small print at the end of the article. Leave empty to use the default footnote set on the Blogs page.">{area("disclosure", 2)}</Field></div>
        <div className="md:col-span-2"><Field label="Topic tags (#hashtags)" hint="Leave empty and tags are generated from the content when you save. You can edit them any time. Each tag gets its own page at /blog/tag/name.">{input("tags")}</Field></div>
      </Group>

      <Group title="Call to action" note="The red contact band at the bottom. Leave both empty to hide it.">
        <Field label="Heading">{input("cta_heading")}</Field>
        <Field label="Text">{input("cta_sub")}</Field>
      </Group>

      <Group title="Search results (SEO)" note="Optional. If left empty, the title, description and tags are generated from the content automatically.">
        <div className="md:col-span-2 flex flex-wrap items-center gap-3">
          <button type="button" onClick={() => autoFill(false)} disabled={suggesting} className="inline-flex items-center gap-2 rounded-full border border-white/15 px-4 py-2 text-xs font-semibold transition-colors hover:border-crimson disabled:opacity-60" data-testid="blog-autofill">
            {suggesting ? <Loader2 size={13} className="animate-spin" /> : <Sparkles size={13} />} Auto-fill empty fields
          </button>
          <button type="button" onClick={() => autoFill(true)} disabled={suggesting} className="rounded-full border border-white/15 px-4 py-2 text-xs font-semibold text-dim transition-colors hover:border-crimson hover:text-white disabled:opacity-60" data-testid="blog-autofill-all">
            Regenerate all
          </button>
          <span className="text-xs text-dim">Fills the search title, description and tags above. Edit freely, then save.</span>
        </div>
        <div className="md:col-span-2"><Field label="Browser and search title" hint="Around 60 characters or fewer.">{input("meta_title")}<span className="mt-1 block text-right text-[11px] text-dim">{form.meta_title.length}/60</span></Field></div>
        <div className="md:col-span-2"><Field label="Search description" hint="Around 155 characters or fewer.">{area("meta_description", 2)}<span className="mt-1 block text-right text-[11px] text-dim">{form.meta_description.length}/155</span></Field></div>
      </Group>

      <div className="flex justify-end gap-3">
        <button type="button" onClick={onClose} className="rounded-full border border-white/15 px-5 py-2.5 text-sm font-semibold transition-colors hover:border-crimson">Cancel</button>
        <button type="submit" disabled={saving} className="inline-flex items-center gap-2 rounded-full bg-crimson px-6 py-2.5 text-sm font-semibold text-cwhite transition-colors hover:bg-white hover:text-ink disabled:opacity-60">
          {saving && <Loader2 size={14} className="animate-spin" />} Save post
        </button>
      </div>
    </form>
  );
}

function DefaultFootnote({ api, withRefresh }) {
  const [text, setText] = useState(null);
  const [saved, setSaved] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    withRefresh(() => api.get("/api/admin/blog-settings"))
      .then(({ data }) => { setText(data.footnote); setSaved(data.footnote); })
      .catch(() => setText(""));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const save = async () => {
    setBusy(true);
    try {
      const { data } = await withRefresh(() => api.put("/api/admin/blog-settings", { footnote: text }));
      setText(data.footnote); setSaved(data.footnote);
      toast.success(data.footnote ? "Default footnote saved." : "Default footnote cleared.");
    } catch {
      toast.error("Could not save the default footnote.");
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="mt-10 rounded-2xl border border-white/10 bg-elevated p-6" data-testid="blog-default-footnote">
      <h2 className="font-display text-lg font-bold tracking-tight">Default footnote</h2>
      <p className="mt-1 text-xs text-dim">Shown at the end of every post that has no footnote of its own. Leave empty and save to show none.</p>
      <textarea value={text ?? ""} onChange={(e) => setText(e.target.value)} disabled={text === null} rows={2} maxLength={1000} className={`${inputCls} mt-3`} data-testid="blog-default-footnote-input" />
      <div className="mt-3 flex justify-end">
        <button type="button" onClick={save} disabled={busy || text === null || text === saved} className="inline-flex items-center gap-2 rounded-full bg-crimson px-5 py-2 text-xs font-semibold text-cwhite transition-colors hover:bg-white hover:text-ink disabled:opacity-50" data-testid="blog-default-footnote-save">
          {busy && <Loader2 size={12} className="animate-spin" />} Save footnote
        </button>
      </div>
    </div>
  );
}

export function BlogManager({ api, withRefresh }) {
  const [posts, setPosts] = useState(null);
  const [editing, setEditing] = useState(null); // null = list, {} = new, {id, form} = existing
  const [opening, setOpening] = useState("");
  const [removing, setRemoving] = useState("");

  const load = useCallback(async () => {
    try {
      const { data } = await withRefresh(() => api.get("/api/admin/blog"));
      setPosts(data);
    } catch {
      toast.error("Could not load blog posts.");
      setPosts([]);
    }
  }, [api, withRefresh]);

  useEffect(() => { load(); }, [load]);

  const edit = async (id) => {
    setOpening(id);
    try {
      const { data } = await withRefresh(() => api.get(`/api/admin/blog/${id}`));
      setEditing({ id, form: toForm(data) });
    } catch {
      toast.error("Could not open that post.");
    } finally {
      setOpening("");
    }
  };

  const remove = async (post) => {
    if (!window.confirm(`Delete "${post.title || "Untitled post"}"? This cannot be undone.`)) return;
    setRemoving(post.id);
    try {
      await withRefresh(() => api.delete(`/api/admin/blog/${post.id}`));
      setPosts((prev) => prev.filter((p) => p.id !== post.id));
      toast.success("Post deleted.");
    } catch {
      toast.error("Could not delete the post.");
    } finally {
      setRemoving("");
    }
  };

  const done = () => { setEditing(null); load(); };

  const list = posts || [];
  const count = (state) => list.filter((p) => p.state === state).length;
  const upcoming = list.filter((p) => p.state === "scheduled" && p.publish_at).sort((a, b) => new Date(a.publish_at) - new Date(b.publish_at))[0];
  const tagCount = new Set(list.flatMap((p) => p.tags || [])).size;
  const dash = (n) => (posts === null ? "-" : n);

  return (
    <section data-testid="admin-blog">
      <div data-testid="blog-dashboard">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <span className="overline">Blogs</span>
            <h1 className="mt-4 font-display text-4xl font-extrabold tracking-tight sm:text-5xl">Dashboard</h1>
          </div>
          <a href="/blog" target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-2 rounded-full border border-white/15 px-4 py-2 text-xs font-semibold transition-colors hover:border-crimson" data-testid="blog-view-public">
            <ExternalLink size={13} /> View public blog
          </a>
        </div>
        <StatGrid className="mt-8">
          <Stat label="Total posts" value={dash(list.length)} testId="blog-stat-total" />
          <Stat label="Live" value={dash(count("live"))} sub="Visible to everyone" testId="blog-stat-live" />
          <Stat label="Scheduled" value={dash(count("scheduled"))} sub={upcoming ? `Next: ${fmt(upcoming.publish_at)}` : "Nothing queued"} testId="blog-stat-scheduled" />
          <Stat label="Drafts" value={dash(count("draft"))} sub="Not published" testId="blog-stat-draft" />
          <Stat label="Topic tags" value={dash(tagCount)} sub="Across all posts" testId="blog-stat-tags" />
          <Stat label="Hidden from search" value={dash(list.filter((p) => p.noindex).length)} sub="Marked noindex" testId="blog-stat-noindex" />
        </StatGrid>
      </div>

      {!editing && <DefaultFootnote api={api} withRefresh={withRefresh} />}

      <div className="mt-16 flex flex-wrap items-end justify-between gap-3">
        <div>
          <span className="overline">Case studies and articles</span>
          <h2 className="mt-3 font-display text-3xl font-extrabold tracking-tight">Posts</h2>
        </div>
        {!editing && (
          <button onClick={() => setEditing({ form: EMPTY })} className="inline-flex items-center gap-2 rounded-full bg-crimson px-5 py-2.5 text-sm font-semibold text-cwhite transition-colors hover:bg-white hover:text-ink" data-testid="blog-new">
            <Plus size={15} /> New post
          </button>
        )}
      </div>

      {editing ? (
        <BlogEditor key={editing.id || "new"} api={api} withRefresh={withRefresh} initial={editing} onClose={() => setEditing(null)} onSaved={done} />
      ) : posts === null ? (
        <div className="mt-10 flex justify-center"><Loader2 size={20} className="animate-spin text-dim" /></div>
      ) : posts.length === 0 ? (
        <div className="mt-8 rounded-2xl border border-dashed border-white/15 py-16 text-center text-sm text-dim" data-testid="blog-empty">
          No posts yet. Click “New post” to write your first one.
        </div>
      ) : (
        <div className="mt-8 overflow-x-auto rounded-2xl border border-white/10 bg-surface" data-testid="blog-list">
          <table className="w-full min-w-[760px] border-collapse text-left text-sm">
            <thead>
              <tr className="border-b border-white/10 text-[11px] uppercase tracking-widest text-dim">
                {["Title", "Status", "Goes live", "Updated", ""].map((h) => (
                  <th key={h || "actions"} className="whitespace-nowrap bg-elevated px-4 py-3 font-semibold">{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {posts.map((p) => {
                const meta = STATE_META[p.state] || STATE_META.draft;
                return (
                  <tr key={p.id} className="border-b border-white/5 align-middle last:border-0 hover:bg-white/[0.03]" data-testid={`blog-row-${p.id}`}>
                    <td className="px-4 py-3">
                      <div className="font-semibold">{p.title || <span className="text-dim">Untitled post</span>}</div>
                      <div className="text-xs text-dim">/blog/{p.slug}</div>
                    </td>
                    <td className="px-4 py-3">
                      <span className={`rounded-full border px-2.5 py-0.5 text-[10px] font-semibold uppercase tracking-wider ${meta.cls}`}>{meta.label}</span>
                    </td>
                    <td className="whitespace-nowrap px-4 py-3 text-xs text-dim">{p.status === "published" ? (p.publish_at ? fmt(p.publish_at) : "On save") : "-"}</td>
                    <td className="whitespace-nowrap px-4 py-3 text-xs text-dim">{fmt(p.updated_at)}</td>
                    <td className="px-4 py-3">
                      <div className="flex justify-end gap-2">
                        <a
                          href={p.state === "live" ? `/blog/${p.slug}` : `/blog/${p.slug}?preview=1`}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex h-8 items-center gap-1.5 rounded-full border border-white/10 px-3 text-xs font-semibold text-dim transition-colors hover:border-crimson hover:text-white"
                          data-testid={`blog-view-${p.id}`}
                        >
                          <Eye size={13} /> {p.state === "live" ? "View" : "Preview"}
                        </a>
                        <button onClick={() => edit(p.id)} disabled={opening === p.id} className="inline-flex h-8 items-center gap-1.5 rounded-full border border-white/10 px-3 text-xs font-semibold text-dim transition-colors hover:border-crimson hover:text-white" data-testid={`blog-edit-${p.id}`}>
                          {opening === p.id ? <Loader2 size={13} className="animate-spin" /> : <Pencil size={13} />} Edit
                        </button>
                        <button onClick={() => remove(p)} disabled={removing === p.id} className="inline-flex h-8 w-8 items-center justify-center rounded-full border border-white/10 text-dim transition-colors hover:border-crimson hover:text-crimson" aria-label="Delete post" data-testid={`blog-delete-${p.id}`}>
                          {removing === p.id ? <Loader2 size={13} className="animate-spin" /> : <Trash2 size={13} />}
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
