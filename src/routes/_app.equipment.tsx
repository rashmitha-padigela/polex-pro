import { createFileRoute } from "@tanstack/react-router";
import { PageHeader, EmptyState } from "@/components/ui-kit";
import { Tags } from "lucide-react";

export const Route = createFileRoute("/_app/equipment")({
  head: () => ({
    meta: [
      { title: "Equipment Tags — POLE X PRO" },
      { name: "description", content: "Catalog of tagged equipment across poles: transformers, crossarms, insulators, hardware, and more." },
      { property: "og:title", content: "Equipment Tags — POLE X PRO" },
      { property: "og:description", content: "Catalog of tagged equipment across poles: transformers, crossarms, insulators, hardware, and more." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: () => (
    <div>
      <PageHeader eyebrow="Assets" title="Equipment tags" description="Transformers, crossarms, insulators, and hardware detected or tagged on poles." />
      <EmptyState icon={Tags} title="No equipment tagged" description="Tags are created automatically by AI or manually by engineers in the measurement workspace." />
    </div>
  ),
});
