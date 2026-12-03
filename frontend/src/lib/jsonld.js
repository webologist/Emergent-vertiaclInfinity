import { useEffect } from "react";

// Injects JSON-LD objects into <head> (React hoists title/meta/link but not scripts) and removes them on unmount.
export function useJsonLd(key, objects) {
  const serialized = objects && objects.length ? JSON.stringify(objects) : "";
  useEffect(() => {
    if (!serialized) return undefined;
    const nodes = JSON.parse(serialized).map((obj) => {
      const el = document.createElement("script");
      el.type = "application/ld+json";
      el.setAttribute("data-blog-jsonld", key);
      el.textContent = JSON.stringify(obj);
      document.head.appendChild(el);
      return el;
    });
    return () => nodes.forEach((n) => n.remove());
  }, [key, serialized]);
}
