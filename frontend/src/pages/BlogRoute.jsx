import { useEffect, useState } from "react";
import { Link, useParams, useSearchParams } from "react-router-dom";
import axios from "axios";
import { Loader2 } from "lucide-react";
import Nav from "@/components/sections/Nav";
import Footer from "@/components/sections/Footer";
import BlogPost from "@/pages/BlogPost";
import { STATIC_POSTS, normalizePost } from "@/data/blog";

const BACKEND = process.env.REACT_APP_BACKEND_URL || "";

const noticeFor = (data) => {
  if (data.state === "scheduled") {
    const when = new Date(data.publish_at).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" });
    return `Preview only. This post is scheduled to go live on ${when}.`;
  }
  if (data.state === "draft") return "Preview only. This post is a draft and is not visible to the public.";
  return "";
};

function Shell({ children }) {
  return (
    <>
      <meta name="robots" content="noindex, nofollow" />
      <Nav />
      <main className="flex min-h-[70vh] items-center justify-center px-6 pt-32 pb-20 text-center">{children}</main>
      <Footer />
    </>
  );
}

// /blog/:slug. Posts live in the database (managed in Admin). The built-in sample is only a fallback
// for its own slug, so a post created in Admin with the same slug takes over.
export default function BlogRoute() {
  const { slug } = useParams();
  const [search] = useSearchParams();
  const preview = search.get("preview") === "1";
  const fallback = STATIC_POSTS.find((p) => p.slug === slug) || null;
  const [view, setView] = useState({ post: fallback, notice: "", status: fallback ? "ready" : "loading" });

  useEffect(() => {
    let off = false;
    setView({ post: fallback, notice: "", status: fallback ? "ready" : "loading" });
    axios
      .get(`${BACKEND}/api/blog/${encodeURIComponent(slug)}`, { params: preview ? { preview: true } : {}, withCredentials: true })
      .then(({ data }) => {
        if (!off) setView({ post: normalizePost(data), notice: noticeFor(data), status: "ready" });
      })
      .catch((err) => {
        if (off || fallback) return;
        setView({ post: null, notice: "", status: err.response?.status === 404 ? "notfound" : "error" });
      });
    return () => {
      off = true;
    };
  }, [slug, preview, fallback]);

  if (view.status === "ready") return <BlogPost post={view.post} notice={view.notice} />;

  if (view.status === "loading") {
    return (
      <Shell>
        <Loader2 size={22} className="animate-spin text-dim" aria-label="Loading" />
      </Shell>
    );
  }

  return (
    <Shell>
      <div data-testid="blog-post-missing">
        <span className="overline">{view.status === "notfound" ? "404" : "Something went wrong"}</span>
        <h1 className="mt-4 font-display text-4xl font-extrabold uppercase tracking-tighter sm:text-5xl">
          {view.status === "notfound" ? "Post not found" : "Could not load this post"}
        </h1>
        <p className="mt-4 text-dim">
          {view.status === "notfound" ? "This article does not exist or is not published yet." : "Please try again in a moment."}
        </p>
        <Link to="/" className="mt-8 inline-block rounded-full border border-white/20 px-7 py-3 text-sm font-semibold transition-colors duration-300 hover:border-crimson">
          Back to home
        </Link>
      </div>
    </Shell>
  );
}
