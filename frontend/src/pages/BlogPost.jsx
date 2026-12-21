import { useEffect } from "react";
import { Link } from "react-router-dom";
import { ChevronRight, ArrowUpRight, ArrowRight, Quote } from "lucide-react";
import Nav from "@/components/sections/Nav";
import Footer from "@/components/sections/Footer";
import { ScrollToTop } from "@/components/ScrollToTop";
import { Reveal } from "@/components/Reveal";
import { useJsonLd } from "@/lib/jsonld";
import { SOLUTION_ONLY_LABEL } from "@/data/blog";

const ORIGIN = "https://verticalinfinity.in";

const RELATED = [
  { label: "Legacy Modernization", to: "/legacy-modernization" },
  { label: "Workflow Automation", to: "/workflow-automation" },
  { label: "Product Development", to: "/product-development" },
];

const absolute = (u) => (!u ? `${ORIGIN}/vi-8-hero.png` : /^https?:\/\//i.test(u) ? u : `${ORIGIN}${u}`);

// Section without a heading number. Only rendered by the caller when it has content.
const Block = ({ id, title, children }) => (
  <section id={id} className="scroll-mt-28 border-t border-white/10 py-12 first:border-t-0 first:pt-0 md:py-16">
    <Reveal>
      <h2 className="font-display text-2xl font-bold tracking-tight md:text-3xl">{title}</h2>
    </Reveal>
    <div className="mt-6">{children}</div>
  </section>
);

// Rich-text story section. HTML is sanitised on the server when saved; styling lives in `.blog-rich` (index.css).
const Rich = ({ html }) => <div className="blog-rich max-w-3xl" dangerouslySetInnerHTML={{ __html: html }} />;

const Bullets = ({ items }) => (
  <ul className="flex flex-col gap-3">
    {items.map((b, i) => (
      <li key={i} className="flex gap-3 text-base leading-relaxed text-white/80">
        <span className="mt-2.5 h-1.5 w-1.5 shrink-0 rounded-full bg-crimson" aria-hidden="true" />
        <span>{b}</span>
      </li>
    ))}
  </ul>
);

export default function BlogPost({ post, notice = "" }) {
  const { content: c, has, sections, facts, cover, cta } = post;
  const canonical = `${ORIGIN}${post.path}`;
  const ogImage = absolute(post.ogImage);
  const hidden = post.noindex || !!notice;
  const hasBody = sections.length > 0 || post.tags.length > 0 || !!post.disclosure;

  // Structured data for search engines. Skipped for hidden (noindex or preview) posts.
  useJsonLd(
    `post-${post.slug}`,
    hidden || !post.slug
      ? null
      : [
          {
            "@context": "https://schema.org",
            "@type": "BlogPosting",
            headline: (post.plainTitle || post.docTitle).slice(0, 110),
            ...(post.metaDescription ? { description: post.metaDescription } : {}),
            image: [ogImage],
            ...(post.datePublished ? { datePublished: post.datePublished } : {}),
            ...(post.dateModified ? { dateModified: post.dateModified } : {}),
            ...(post.keywords ? { keywords: post.keywords } : {}),
            mainEntityOfPage: { "@type": "WebPage", "@id": canonical },
            author: { "@type": "Organization", name: "Vertical Infinity", url: ORIGIN },
            publisher: {
              "@type": "Organization",
              name: "Vertical Infinity",
              url: ORIGIN,
              logo: { "@type": "ImageObject", url: `${ORIGIN}/vi-logo-horizontal.png` },
            },
          },
          {
            "@context": "https://schema.org",
            "@type": "BreadcrumbList",
            itemListElement: [
              { "@type": "ListItem", position: 1, name: "Home", item: `${ORIGIN}/` },
              { "@type": "ListItem", position: 2, name: "Blog", item: `${ORIGIN}/blog` },
              { "@type": "ListItem", position: 3, name: post.breadcrumb, item: canonical },
            ],
          },
        ],
  );

  useEffect(() => {
    window.scrollTo(0, 0);
  }, [post.path]);

  return (
    <>
      <title>{post.docTitle}</title>
      {post.metaDescription ? <meta name="description" content={post.metaDescription} /> : null}
      {post.keywords ? <meta name="keywords" content={post.keywords} /> : null}
      {post.slug ? <link rel="canonical" href={canonical} /> : null}
      <meta name="robots" content={hidden ? "noindex, nofollow" : "index, follow, max-image-preview:large, max-snippet:-1, max-video-preview:-1"} />
      <meta property="og:type" content="article" />
      <meta property="og:title" content={post.docTitle} />
      {post.metaDescription ? <meta property="og:description" content={post.metaDescription} /> : null}
      {post.slug ? <meta property="og:url" content={canonical} /> : null}
      <meta property="og:image" content={ogImage} />
      <meta name="twitter:card" content="summary_large_image" />
      <meta name="twitter:title" content={post.docTitle} />
      {post.metaDescription ? <meta name="twitter:description" content={post.metaDescription} /> : null}

      <Nav />
      <main data-testid="blog-post-page">
        {/* HERO */}
        <section className="border-b border-white/10 pt-32 pb-14 md:pt-40 md:pb-20" data-testid="blog-post-hero">
          <div className={`container-x grid items-center gap-12 ${cover ? "lg:grid-cols-[minmax(0,1fr)_400px] xl:grid-cols-[minmax(0,1fr)_460px]" : ""}`}>
            <div>
              {notice && (
                <p className="mb-6 rounded-xl border border-crimson/50 bg-crimson/10 px-4 py-3 text-sm text-crimson" role="status" data-testid="blog-post-notice">
                  {notice}
                </p>
              )}
              <nav className="mb-8 flex items-center gap-2 text-xs text-dim" aria-label="Breadcrumb" data-testid="blog-post-breadcrumb">
                <Link to="/" className="transition-colors hover:text-crimson">Home</Link>
                <ChevronRight size={13} />
                <Link to="/blog" className="transition-colors hover:text-crimson">Blog</Link>
                <ChevronRight size={13} />
                <span className="text-white">{post.breadcrumb}</span>
              </nav>
              <Reveal>
                {post.labels.length > 0 && (
                  <div className="flex flex-wrap items-center gap-2" data-testid="blog-post-labels">
                    {post.labels.map((l, i) => (
                      <span
                        key={`${l}-${i}`}
                        className={`rounded-full px-3.5 py-1.5 text-[11px] font-semibold uppercase tracking-[0.18em] ${
                          i === 0 ? "bg-crimson text-cwhite" : "border border-white/20 text-white/85"
                        }`}
                      >
                        {l}
                      </span>
                    ))}
                  </div>
                )}
                {post.titleParts.length > 0 && (
                  <h1 className="mt-4 font-display text-4xl font-extrabold uppercase leading-[0.98] tracking-tighter sm:text-5xl xl:text-6xl" data-testid="blog-post-heading">
                    {post.titleParts.map((p, i) => (
                      <span key={i} className={p.accent ? "text-crimson" : ""}>{p.text}</span>
                    ))}
                  </h1>
                )}
                {post.subtitle && <p className="mt-6 max-w-2xl text-base leading-relaxed text-dim md:text-lg">{post.subtitle}</p>}
              </Reveal>
              {facts.length > 0 && (
                <Reveal delay={0.1}>
                  <dl className={`mt-10 grid grid-cols-1 gap-px overflow-hidden rounded-2xl border border-white/10 bg-white/10 ${facts.length > 1 ? "sm:grid-cols-[2fr_1fr]" : ""}`}>
                    {facts.map((f) => (
                      <div key={f.label} className="bg-ink p-5">
                        <dt className="text-[11px] font-semibold uppercase tracking-[0.2em] text-dim">{f.label}</dt>
                        {f.value && <dd className="mt-2 font-display text-base font-semibold">{f.value}</dd>}
                        {f.note && <p className="mt-2 text-[13px] font-normal leading-snug text-dim">{f.note}</p>}
                      </div>
                    ))}
                  </dl>
                </Reveal>
              )}
            </div>

            {sections.length > 0 && (
              <nav className="lg:hidden" aria-label="In this article" data-testid="blog-post-index">
                <p className="text-[11px] font-semibold uppercase tracking-[0.2em] text-dim">In this article</p>
                <ul className="mt-3 divide-y divide-white/10 border-y border-white/10">
                  {sections.map((s) => (
                    <li key={s.id}>
                      <a href={`#${s.id}`} className="flex items-center justify-between py-3 text-sm transition-colors hover:text-crimson">
                        {s.label}
                        <ChevronRight size={14} className="text-dim" aria-hidden="true" />
                      </a>
                    </li>
                  ))}
                </ul>
              </nav>
            )}

            {cover && (
              <Reveal delay={0.15}>
                <figure data-testid="blog-post-cover">
                  <div className="mx-auto aspect-square w-full max-w-[460px] overflow-hidden rounded-2xl border border-white/10 bg-elevated">
                    <img src={cover.src} alt={cover.alt} fetchPriority="high" className="h-full w-full object-cover" />
                  </div>
                  {cover.caption && <figcaption className="mx-auto mt-3 max-w-[460px] text-xs text-dim">{cover.caption}</figcaption>}
                </figure>
              </Reveal>
            )}
          </div>
        </section>

        {/* BODY: each section, and its index link, only appears when it has content */}
        {hasBody && (
          <section className="py-16 md:py-24">
            <div className={`container-x grid gap-14 ${sections.length > 0 ? "lg:grid-cols-[240px_minmax(0,1fr)]" : ""}`}>
              {sections.length > 0 && (
                <aside className="hidden lg:block">
                  <nav className="sticky top-28 flex flex-col gap-1 border-l border-white/10 text-sm" aria-label="On this page" data-testid="blog-post-toc">
                    {sections.map((s) => (
                      <a key={s.id} href={`#${s.id}`} className="-ml-px border-l border-transparent py-1.5 pl-4 text-dim transition-colors hover:border-crimson hover:text-white">
                        {s.label}
                      </a>
                    ))}
                  </nav>
                </aside>
              )}

              <article className="min-w-0 max-w-4xl" data-testid="blog-post-content">
                {has.client && (
                  <Block id="client" title="About the client"><Rich html={c.client} /></Block>
                )}

                {has.issue && (
                  <Block id="issue" title="The issue">
                    {c.issue.html && <Rich html={c.issue.html} />}
                    {c.issue.points.length > 0 && <Bullets items={c.issue.points} />}
                    {c.issue.note && <p className="mt-6 max-w-3xl border-l-2 border-crimson pl-5 text-base leading-relaxed text-white/90">{c.issue.note}</p>}
                  </Block>
                )}

                {has.solution && <Block id="solution" title={has.issue ? "How we solved it" : SOLUTION_ONLY_LABEL}><Rich html={c.solution} /></Block>}
                {has.results && <Block id="results" title="Results"><Rich html={c.results} /></Block>}
                {has.tradeoffs && <Block id="tradeoffs" title="Challenges and trade-offs"><Rich html={c.tradeoffs} /></Block>}

                {has.lessons && (
                  <Block id="lessons" title="Lessons learnt">
                    <ul className="flex flex-col gap-4">
                      {c.lessons.map((l, i) => (
                        <li key={i} className="flex gap-3 text-base leading-relaxed text-white/80">
                          <span className="mt-2.5 h-1.5 w-1.5 shrink-0 rounded-full bg-crimson" aria-hidden="true" />
                          <span>{l.title && <strong className="font-semibold text-white">{l.title} </strong>}{l.body}</span>
                        </li>
                      ))}
                    </ul>
                  </Block>
                )}

                {has.testimonial && (
                  <Block id="testimonial" title="In the client's words">
                    <blockquote className="rounded-2xl border border-white/10 border-l-4 border-l-crimson bg-elevated p-7 md:p-9" data-testid="blog-post-testimonial">
                      <Quote size={28} className="text-crimson" aria-hidden="true" />
                      <p className="mt-4 font-display text-xl font-semibold leading-snug tracking-tight md:text-2xl">{c.testimonial.quote}</p>
                      {c.testimonial.by && <footer className="mt-5 text-sm text-dim">{c.testimonial.by}</footer>}
                    </blockquote>
                  </Block>
                )}

                {post.tags.length > 0 && (
                  <div className="flex flex-wrap gap-2 pt-4" aria-label="Tags" data-testid="blog-post-tags">
                    {post.tags.map((tag) => (
                      <Link key={tag} to={`/blog/tag/${tag}`} className="rounded-full border border-white/15 px-3.5 py-1.5 text-xs text-dim transition-colors duration-300 hover:border-crimson hover:text-white">#{tag}</Link>
                    ))}
                  </div>
                )}

                {post.disclosure && (
                  <p className="mt-10 border-t border-white/10 pt-6 text-xs leading-relaxed text-dim" data-testid="blog-post-disclosure">
                    {post.disclosure}
                  </p>
                )}
              </article>
            </div>
          </section>
        )}

        {/* CTA: hidden when both fields are empty */}
        {cta && (
          <section className="border-t border-white/10 bg-crimson py-20 text-cwhite dark:bg-[#8F121F] md:py-28" data-testid="blog-post-cta">
            <div className="container-x grid gap-12 lg:grid-cols-[1.2fr_1fr] lg:items-end">
              <Reveal>
                <span className="text-xs font-semibold uppercase tracking-[0.25em] text-cwhite/70">Let's talk</span>
                {cta.heading && (
                  <h2 className="mt-4 font-display text-3xl font-extrabold uppercase leading-[0.98] tracking-tighter sm:text-4xl lg:text-5xl">{cta.heading}</h2>
                )}
                {cta.sub && <p className="mt-6 max-w-xl text-base leading-relaxed text-cwhite/85">{cta.sub}</p>}
                <div className="mt-8 flex flex-col gap-4 sm:flex-row">
                  <Link
                    to="/#contact"
                    data-testid="blog-post-cta-primary"
                    className="group flex w-max items-center gap-3 rounded-full bg-cwhite px-7 py-4 text-sm font-semibold text-cink transition-colors duration-300 hover:bg-cink hover:text-cwhite"
                  >
                    Talk to our team
                    <ArrowUpRight size={16} className="transition-transform duration-300 group-hover:-translate-y-0.5 group-hover:translate-x-0.5" />
                  </Link>
                  <a
                    href="mailto:hello@verticalinfinity.in"
                    className="flex w-max items-center gap-2 rounded-full border border-cwhite/40 px-7 py-4 text-sm font-semibold transition-colors duration-300 hover:border-cwhite"
                  >
                    hello@verticalinfinity.in
                  </a>
                </div>
              </Reveal>
              <Reveal delay={0.1}>
                <p className="text-xs font-semibold uppercase tracking-[0.25em] text-cwhite/70">Related services</p>
                <ul className="mt-4 flex flex-col divide-y divide-cwhite/20 border-y border-cwhite/20">
                  {RELATED.map((r) => (
                    <li key={r.to}>
                      <Link to={r.to} className="group flex items-center justify-between py-4 font-display text-lg font-semibold transition-colors hover:text-cwhite/80">
                        {r.label}
                        <ArrowRight size={18} className="transition-transform duration-300 group-hover:translate-x-1" />
                      </Link>
                    </li>
                  ))}
                </ul>
              </Reveal>
            </div>
          </section>
        )}
      </main>
      <Footer />
      <ScrollToTop />
    </>
  );
}
