import { createFileRoute } from "@tanstack/react-router";
import { PageHeader, EmptyState } from "@/components/ui-kit";
import { Ruler } from "lucide-react";

export const Route = createFileRoute("/_app/measurements")({
  head: () => ({
    meta: [
      { title: "Measurements — POLE X PRO" },
      { name: "description", content: "AI + manual pole and equipment measurements with full audit history." },
      { property: "og:title", content: "Measurements — POLE X PRO" },
      { property: "og:description", content: "AI + manual pole and equipment measurements with full audit history." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: () => (
    <div>
      <PageHeader eyebrow="Engineering" title="Measurements" description="AI-generated and engineer-verified measurements with full audit history." />
      <EmptyState icon={Ruler} title="No measurements yet" description="Measurements appear here once AI analysis completes or engineers annotate a photo." />
    </div>
  ),
});
