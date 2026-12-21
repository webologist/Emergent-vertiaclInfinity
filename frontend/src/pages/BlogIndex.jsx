import { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import axios from "axios";
import { ChevronRight, ArrowRight } from "lucide-react";
import Nav from "@/components/sections/Nav";
import Footer from "@/components/sections/Footer";
import { ScrollToTop } from "@/components/ScrollToTop";
import { Reveal } from "@/components/Reveal";
import { useJsonLd } from "@/lib/jsonld";

const ORIGIN = "https://verticalinfinity.in";
const BACKEND = process.env.REACT_APP_BACKEND_URL || "";
const INDEX_TITLE = "Blog: case studies and insights | Vertical Infinity";
const INDEX_DESC =
  "Case studies and practical notes from Vertical Infinity on product development, workflow automation, legacy modernization and AI automation.";

// Tags that name an industry. Shown as the big highlighted row on the blog index.
const INDUSTRY_TAGS = ["fintech", "digitalgold", "education", "edtech", "ecommerce", "clinicwebsite"];

const prettySlug =(s) => s.replace(/-/g, " ").replace(/^./, (c) => c.toUpperCase());

function Card({ post }) {
  const title = post.title || prettySlug(post.slug);
  const href = `/blog/${post.slug}`;
  return (
    <article className="group flex flex-col overflow-hidden rounded-2xl border border-white/10 bg-surface transition-colors duration-300 hover:border-crimson/60" data-testid="blog-card">
      {post.cover_image ? (
        <Link to={href} className="block aspect-[4/3] overflow-hidden bg-elevated" tabIndex={-1} aria-hidden="true">
          <img src={post.cover_image} alt={post.cover_alt || ""} loading="lazy" className="h-full w-full object-cover transition-transform duration-500 group-hover:scale-[1.03]" />
        </Link>
      ) : null}
      <div className="flex flex-1 flex-col p-6">
        {post.labels[0] && post.labels[0].trim().toLowerCase() !== "case study" && (
          <div className="mb-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] font-semibold uppercase tracking-[0.18em] text-dim">
            <span className="text-crimson">{post.labels[0]}</span>
          </div>
        )}
        <h2 className="font-display text-xl font-bold leading-snug tracking-tight">
          <Link to={href} className="transition-colors hover:text-crimson">{title}</Link>
        </h2>
        {(post.subtitle || post.description) && (
          <p className="mt-3 line-clamp-3 text-sm leading-relaxed text-white/70">{post.subtitle || post.description}</p>
        )}
        <div className="mt-auto flex flex-col gap-3 pt-5">
          <Link to={href} className="inline-flex items-center gap-1.5 self-center rounded-full bg-crimson px-5 py-2 text-sm font-semibold text-cwhite transition-colors duration-300 hover:bg-crimson/85" aria-label={`Read ${title}`}>
            Read <ArrowRight size={14} />
          </Link>
        </div>
      </div>
    </article>
  );
}

// /blog and /blog/tag/:tag. Lists live posts only; everything shown is optional per post.
export default function BlogIndex() {
  const { tag: rawTag } = useParams();
  const tag = (rawTag || "").toLowerCase();
  const [view, setView] = useState({ status: "loading", posts: [], tags: [] });

  useEffect(() => {
    let off = false;
    setView((v) => ({ ...v, status: "loading" }));
    axios
      .get(`${BACKEND}/api/blog`, { params: tag ? { tag } : {} })
      .then(({ data }) => !off && setView({ status: "ready", posts: data.posts || [], tags: data.tags || [] }))
      .catch(() => !off && setView({ status: "error", posts: [], tags: [] }));
    return () => { off = true; };
  }, [tag]);

  const { status, posts, tags } = view;
  // Industry tags are pulled out of the list and shown first; everything else is a plain link below.
  const industryTags = INDUSTRY_TAGS.map((name) => tags.find((t) => t.tag === name)).filter(Boolean);
  const otherTags = tags.filter((t) => !INDUSTRY_TAGS.includes(t.tag)).slice(0, 16);
  const path = tag ? `/blog/tag/${tag}` : "/blog";
  const title = tag ? `#${tag} articles | Vertical Infinity` : INDEX_TITLE;
  const description = tag ? `Articles and case studies tagged #${tag} from Vertical Infinity.` : INDEX_DESC;
  // Thin pages stay out of search results: an empty index, or a tag page with a single post.
  const robots = status !== "ready" ? null : posts.length === 0 ? "noindex, nofollow" : tag && posts.length < 2 ? "noindex, follow" : null;
  const indexable = status === "ready" && posts.length > 0 && !robots;

  useJsonLd(
    `index-${path}`,
    indexable
      ? [
          {
            "@context": "https://schema.org",
            "@type": "CollectionPage",
            name: title,
            description,
            url: `${ORIGIN}${path}`,
            isPartOf: { "@type": "WebSite", name: "Vertical Infinity", url: ORIGIN },
            mainEntity: {
              "@type": "ItemList",
              itemListElement: posts.map((p, i) => ({
                "@type": "ListItem",
                position: i + 1,
                url: `${ORIGIN}/blog/${p.slug}`,
                name: p.title || prettySlug(p.slug),
              })),
            },
          },
          {
            "@context": "https://schema.org",
            "@type": "BreadcrumbList",
            itemListElement: [
              { "@type": "ListItem", position: 1, name: "Home", item: `${ORIGIN}/` },
              { "@type": "ListItem", position: 2, name: "Blog", item: `${ORIGIN}/blog` },
              ...(tag ? [{ "@type": "ListItem", position: 3, name: `#${tag}`, item: `${ORIGIN}${path}` }] : []),
            ],
          },
        ]
      : null,
  );

  return (
    <>
      <title>{title}</title>
      <meta name="description" content={description} />
      <link rel="canonical" href={`${ORIGIN}${path}`} />
      <meta name="robots" content={robots || "index, follow, max-image-preview:large, max-snippet:-1, max-video-preview:-1"} />
      <meta property="og:type" content="website" />
      <meta property="og:title" content={title} />
      <meta property="og:description" content={description} />
      <meta property="og:url" content={`${ORIGIN}${path}`} />
      <meta property="og:image" content={`${ORIGIN}/vi-8-hero.png`} />
      <meta name="twitter:card" content="summary_large_image" />
      <meta name="twitter:title" content={title} />
      <meta name="twitter:description" content={description} />

      <ScrollToTop />
      <Nav />
      <main data-testid="blog-index-page">
        <section className="border-b border-white/10 pt-32 pb-12 md:pt-40 md:pb-16">
          <div className="container-x">
            <nav className="mb-8 flex items-center gap-2 text-xs text-dim" aria-label="Breadcrumb">
              <Link to="/" className="transition-colors hover:text-crimson">Home</Link>
              <ChevronRight size={13} />
              {tag ? <Link to="/blog" className="transition-colors hover:text-crimson">Blog</Link> : <span className="text-white">Blog</span>}
              {tag && (<><ChevronRight size={13} /><span className="text-white">#{tag}</span></>)}
            </nav>
            <Reveal>
              <span className="overline">{tag ? "Tag" : "Blog"}</span>
              <h1 className="mt-4 font-display text-4xl font-extrabold uppercase tracking-tighter sm:text-5xl md:text-6xl">
                {tag ? <>#{tag}</> : <>Case studies <span className="text-crimson">and notes</span></>}
              </h1>
              <p className="mt-5 max-w-2xl text-base leading-relaxed text-white/75">{description}</p>
            </Reveal>
            {tags.length > 0 && (
              <div className="mt-8" aria-label="Browse by tag" data-testid="blog-tag-filter">
                {/* Industry tags: big, bold, highlighted */}
                <div className="flex flex-wrap items-center gap-3" data-testid="blog-industry-tags">
                  <Link to="/blog" className={`rounded-full border-2 px-6 py-2.5 text-base font-extrabold uppercase tracking-wide transition-colors duration-300 hover:border-crimson ${!tag ? "border-crimson text-white" : "border-white/25 text-dim hover:text-white"}`}>All</Link>
                  {industryTags.map((t) => (
                    <Link
                      key={t.tag}
                      to={`/blog/tag/${t.tag}`}
                      className={`rounded-full border-2 border-crimson px-6 py-2.5 text-base font-extrabold tracking-wide transition-colors duration-300 ${t.tag === tag ? "bg-crimson text-cwhite" : "bg-crimson/10 text-crimson hover:bg-crimson hover:text-cwhite"}`}
                    >
                      #{t.tag} <span className="font-semibold opacity-70">{t.count}</span>
                    </Link>
                  ))}
                </div>
                {/* Other hashtags: simple links below */}
                {otherTags.length > 0 && (
                  <div className="mt-5 flex flex-wrap items-center gap-x-5 gap-y-2 text-sm" data-testid="blog-other-tags">
                    {otherTags.map((t) => (
                      <Link
                        key={t.tag}
                        to={`/blog/tag/${t.tag}`}
                        className={`underline-offset-4 transition-colors duration-300 hover:text-crimson hover:underline ${t.tag === tag ? "font-semibold text-crimson underline" : "text-dim"}`}
                      >
                        #{t.tag} <span className="opacity-60">{t.count}</span>
                      </Link>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        </section>

        <section className="py-14 md:py-20">
          <div className="container-x">
            {status === "loading" && (
              <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-3" aria-busy="true">
                {[0, 1, 2].map((i) => <div key={i} className="h-72 animate-pulse rounded-2xl border border-white/10 bg-surface" />)}
              </div>
            )}
            {status === "error" && <p className="text-dim" data-testid="blog-index-error">Could not load the articles. Please try again in a moment.</p>}
            {status === "ready" && posts.length === 0 && (
              <div data-testid="blog-index-empty">
                <p className="text-lg text-white/80">{tag ? `No articles are tagged #${tag} yet.` : "New articles are on the way."}</p>
                <Link to={tag ? "/blog" : "/"} className="mt-6 inline-block rounded-full border border-white/20 px-7 py-3 text-sm font-semibold transition-colors duration-300 hover:border-crimson">
                  {tag ? "All articles" : "Back to home"}
                </Link>
              </div>
            )}
            {status === "ready" && posts.length > 0 && (
              <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-3" data-testid="blog-grid">
                {posts.map((p) => <Card key={p.slug} post={p} />)}
              </div>
            )}
          </div>
        </section>
      </main>
      <Footer />
    </>
  );
}
