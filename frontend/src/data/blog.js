// Blog data helpers. Posts come from the admin-managed API (see components/admin/BlogManager.jsx).
// Every field is optional: normalizePost() turns a raw post into a view model in which empty fields
// are empty, and BlogPost.jsx renders (and links to) only the sections that have content.

const t = (v) => (typeof v === "string" ? v.trim() : "");
const list = (v) => (Array.isArray(v) ? v.map(t).filter(Boolean) : []);

// Paragraphs are separated by a blank line.
export const toParas = (s) => t(s).split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean);

// Story sections are rich text (sanitised HTML from the editor). Older posts hold plain text, shown as paragraphs.
const HTML_RE = /<\/?(p|br|ul|ol|li|h[1-6]|strong|b|em|i|u|s|a|blockquote|code|pre|hr)\b/i;
const esc = (x) => x.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
export const toHtml = (v) => {
  const s = t(v);
  if (!s) return "";
  if (HTML_RE.test(s)) return s;
  return toParas(s).map((p) => `<p>${esc(p).replace(/\n/g, "<br>")}</p>`).join("");
};
const htmlText = (h) => h.replace(/<[^>]*>/g, " ").replace(/&nbsp;|&#160;/g, " ").replace(/\s+/g, " ").trim();

// With no separate "The issue" section, the solution section carries both.
export const SOLUTION_ONLY_LABEL = "Issues and how we solved them";

const SECTION_LABELS = [
  ["client", "About the client"],
  ["issue", "The issue"],
  ["solution", "How we solved it"],
  ["results", "Results"],
  ["tradeoffs", "Challenges and trade-offs"],
  ["lessons", "Lessons learnt"],
  ["testimonial", "Client voice"],
];

export function normalizePost(raw = {}) {
  const title = t(raw.title);
  const highlight = t(raw.highlight);
  const at = title && highlight ? title.toLowerCase().lastIndexOf(highlight.toLowerCase()) : -1;
  const titleParts = !title
    ? []
    : at >= 0
      ? [
          { text: title.slice(0, at) },
          { text: title.slice(at, at + highlight.length), accent: true },
          { text: title.slice(at + highlight.length) },
        ].filter((p) => p.text.length)
      : [{ text: title }];

  const facts = [];
  if (t(raw.industry) || t(raw.industry_note)) facts.push({ label: "Industry", value: t(raw.industry), note: t(raw.industry_note) });
  if (t(raw.year)) facts.push({ label: "Year", value: t(raw.year) });

  const issue = { html: toHtml(raw.issue), points: list(raw.issue_points), note: t(raw.issue_note) };
  const lessons = list(raw.lessons).map((l) => {
    const i = l.indexOf(" | ");
    return i > 0 ? { title: l.slice(0, i).trim(), body: l.slice(i + 3).trim() } : { title: "", body: l };
  });
  const testimonial = t(raw.testimonial_quote) ? { quote: t(raw.testimonial_quote), by: t(raw.testimonial_by) } : null;
  const content = {
    client: toHtml(raw.client_intro),
    issue,
    solution: toHtml(raw.solution),
    results: toHtml(raw.results),
    tradeoffs: toHtml(raw.tradeoffs),
    lessons,
    testimonial,
  };
  const has = {
    client: htmlText(content.client).length > 0,
    issue: htmlText(issue.html).length > 0 || issue.points.length > 0 || !!issue.note,
    solution: htmlText(content.solution).length > 0,
    results: htmlText(content.results).length > 0,
    tradeoffs: htmlText(content.tradeoffs).length > 0,
    lessons: lessons.length > 0,
    testimonial: !!testimonial,
  };
  const slug = t(raw.slug);
  const cover = t(raw.cover_image);
  // "seo" is computed by the API: the author's own value, or an automatic one when the field is empty.
  const seo = raw.seo || {};
  const tags = (list(raw.tags).length ? list(raw.tags) : list(seo.tags)).map((x) => x.replace(/^#/, ""));
  const plainTitle = title;

  return {
    slug,
    path: `/blog/${slug}`,
    noindex: !!raw.noindex,
    docTitle: t(raw.meta_title) || t(seo.meta_title) || (title ? `${title} | Vertical Infinity` : "Article | Vertical Infinity"),
    metaDescription: t(raw.meta_description) || t(seo.meta_description) || t(raw.subtitle),
    keywords: tags.join(", "),
    plainTitle,
    datePublished: t(raw.publish_at) || t(raw.created_at),
    dateModified: t(raw.updated_at) || t(raw.publish_at) || t(raw.created_at),
    breadcrumb: title || "Article",
    titleParts,
    subtitle: t(raw.subtitle),
    labels: list(raw.labels),
    facts,
    cover: cover ? { src: cover, alt: t(raw.cover_alt), caption: t(raw.cover_caption) } : null,
    ogImage: t(raw.og_image) || cover,
    content,
    has,
    sections: SECTION_LABELS.filter(([id]) => has[id]).map(([id, label]) => ({ id, label: id === "solution" && !has.issue ? SOLUTION_ONLY_LABEL : label })),
    tags,
    disclosure: t(raw.disclosure) || t(raw.default_footnote),
    cta: t(raw.cta_heading) || t(raw.cta_sub) ? { heading: t(raw.cta_heading), sub: t(raw.cta_sub) } : null,
  };
}

// Sample case study shown at /blog/loan-approval-two-days-to-ten-minutes until real posts are created in Admin.
// A post with the same slug created in Admin takes precedence over this sample.
const SAMPLE_RAW = {
  slug: "loan-approval-two-days-to-ten-minutes",
  noindex: true,
  title: "How a lender cut loan approval from two days to ten minutes",
  highlight: "ten minutes",
  subtitle: "Replacing a batch-driven monolith with an event-driven decision platform, without pausing a single disbursement.",
  labels: ["Case study", "Financial services", "2026"],
  industry: "Financial services (digital lending)",
  industry_note: "A mid-size non-banking lender in India, around 1,200 employees and 40 branches.",
  year: "2026",
  cover_image: "/blog/loan-approval-two-days-to-ten-minutes/cover-square.jpg",
  og_image: "/blog/loan-approval-two-days-to-ten-minutes/cover-og.jpg",
  cover_alt: "Diagram contrasting a slow sequential approval chain on the left with a fast parallel decision flow on the right",
  cover_caption: "Before: one chain, one failure restarts everything. After: parallel checks feeding one decision.",
  client_intro:
    "Our client is a growing non-banking lender serving retail and small-business borrowers across India through a network of 40 branches. Their name and internal details are withheld at their request, and this story is shared with their written approval.\n\n[Add two or three lines on the client's business, customers and why they approached us.]",
  issue:
    "Every loan application passed through a nightly batch job. Credit checks, document verification and fraud rules ran in sequence, and a single failure sent the whole file back to the start. Customers waited up to two days for an answer, and relationship managers were chasing status by phone.",
  issue_points: [
    "Approval took 36 to 48 hours on average.",
    "One in five applications was abandoned before a decision.",
    "Peak-season traffic doubled batch run time and caused missed cut-offs.",
  ],
  issue_note: "The business problem was lost applicants. The technical problem was a design that could not process anything until the whole batch was ready.",
  solution:
    "We started by mapping the real flow. Two weeks of interviews and log analysis showed that about 60% of the wait time was queueing, not computation, so faster code alone would not have helped. We split the pipeline into independent steps instead: credit bureau, KYC, fraud and income checks now run in parallel as separate consumers of a single application event.\n\nDecision rules moved out of code into a versioned decision engine that the credit team edits and tests in a sandbox, so a policy change no longer needs a release. Each step retries on its own and parks failed items on a dead-letter queue with an alert, so one bad document no longer blocks a file.\n\nWe did not switch over in one go. New applications moved to the new path by cohort (5%, 25%, then 100%) while the old batch handled the rest, and a comparison job flagged any decision that differed between the two.",
  results:
    "Measured over [90] days after full cutover against the [90] days before, median approval time fell from 42 hours to 8 minutes, a drop of 99%. Completed applications rose from 62% to 83%, and the platform handled 3.4x the previous peak throughput, from 1.2k to 4.1k applications a day, without manual scaling.\n\nCost per decision fell by 41%, from ₹310 to ₹183, and monthly batch failures went from 14 to none because the batch no longer exists. [Figures are illustrative samples; replace with verified numbers from the client's own reporting.]",
  tradeoffs:
    "Moving to an event bus instead of buying a bigger batch server gave us parallelism and resilience, but it also meant new operational skills for the client's team and harder debugging across services. We addressed this with tracing and a runbook for the first on-call rotations.\n\nBecause services no longer lock each other, status can lag by a few seconds, so we added explicit processing states to the status screen. The gradual cutover kept downtime at zero and gave us a safe rollback, at the cost of six weeks running two systems and reconciling them daily. Business-editable rules let policy change in hours, but needed an approval workflow and a test sandbox to stop a bad rule going live.",
  lessons: [
    "Measure waiting before optimizing work. | Most of the delay was queueing, so faster code alone would not have helped.",
    "Run the old and new side by side. | The comparison job caught 11 rule differences before customers did.",
    "Involve the credit team from week one. | They owned the rules, so they owned the outcome.",
    "Plan for dead letters. | Decide who looks at failed items and how fast, before launch.",
    "Agree on metrics up front. | Defining approval time in week one avoided arguments in week fourteen.",
  ],
  testimonial_quote:
    "[Replace with a real quote, with the client's written approval. Keep it specific: what changed for the business, and how the team worked with ours.]",
  testimonial_by: "[Name or role, e.g. Head of Credit Operations], [Anonymized client]",
  disclosure: "Client and partner names are withheld in accordance with confidentiality obligations and applicable legal requirements.",
  tags: ["financial-services", "2026", "fintech", "digital-lending", "loan-origination", "event-driven-architecture", "legacy-modernization", "microservices", "kafka", "case-study"],
  cta_heading: "Facing a similar bottleneck?",
  cta_sub: "Tell us where work gets stuck. We reply within two business days with a first view of what to fix and what to leave alone.",
  meta_title: "How a Lender Cut Loan Approval from Two Days to Ten Minutes | Vertical Infinity",
  meta_description:
    "Case study: how an event-driven decision platform cut loan approval time by 99% with zero downtime. The issue, how we solved it, results, trade-offs and lessons learnt.",
};

export const STATIC_POSTS = [normalizePost(SAMPLE_RAW)];
