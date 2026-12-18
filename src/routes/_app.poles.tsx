import { createFileRoute } from "@tanstack/react-router";
import { PageHeader, EmptyState } from "@/components/ui-kit";
import { Boxes } from "lucide-react";

export const Route = createFileRoute("/_app/poles")({
  head: () => ({
    meta: [
      { title: "Pole Inventory — POLE X PRO" },
      { name: "description", content: "Browse the full inventory of utility poles across projects and companies." },
      { property: "og:title", content: "Pole Inventory — POLE X PRO" },
      { property: "og:description", content: "Browse the full inventory of utility poles across projects and companies." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: () => (
    <div>
      <PageHeader eyebrow="Assets" title="Pole inventory" description="All poles across your workspace, filterable by project, condition, and location." />
      <EmptyState icon={Boxes} title="Pole inventory is empty" description="Create a project and start capturing poles from the field." />
    </div>
  ),
});
