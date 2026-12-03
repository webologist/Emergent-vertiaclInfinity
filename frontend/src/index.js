import React from "react";
import ReactDOM from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import "@/index.css";
import App from "@/App";

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 60_000,
      refetchOnWindowFocus: false,
    },
  },
});

const container = document.getElementById("root");
const tree = (
  <React.StrictMode>
    <QueryClientProvider client={queryClient}>
      <App />
    </QueryClientProvider>
  </React.StrictMode>
);

// Blog pages are answered by the API with their own head tags and a plain-HTML copy of the content (data-snapshot).
// Mount fresh over it and drop the server's head tags, since the page sets the same ones itself.
if (container.hasAttribute("data-snapshot")) {
  document.querySelectorAll("[data-ssr]").forEach((n) => n.remove());
  ReactDOM.createRoot(container).render(tree);
// Prerendered builds ship real HTML in #root — hydrate it; otherwise mount fresh (dev server).
} else if (container.hasChildNodes()) {
  ReactDOM.hydrateRoot(container, tree, { onRecoverableError: () => {} });
} else {
  ReactDOM.createRoot(container).render(tree);
}
