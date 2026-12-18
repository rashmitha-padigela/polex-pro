import { createFileRoute, redirect } from "@tanstack/react-router";

// Kept only as a compatibility redirect. Plan & Profile belongs in the
// existing pole-designer View area and has no separate dataset or page.
export const Route = createFileRoute("/_app/plan-profile")({
  head: () => ({ meta: [
    { title: "Plan & Profile — POLE X PRO" },
    { name: "description", content: "Engineering plan and profile drawings in the POLE X PRO designer." },
    { property: "og:title", content: "Plan & Profile — POLE X PRO" },
    { property: "og:description", content: "Engineering plan and profile drawings." },
    { property: "og:type", content: "website" },
    { name: "twitter:card", content: "summary" },
  ] }),
  beforeLoad: () => { throw redirect({ to: "/pole-designer" }); },
});
