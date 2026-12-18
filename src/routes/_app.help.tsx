import { createFileRoute } from "@tanstack/react-router";
import { PageHeader, Card } from "@/components/ui-kit";

export const Route = createFileRoute("/_app/help")({
  head: () => ({
    meta: [
      { title: "Help — POLE X PRO" },
      { name: "description", content: "Documentation, workflow guides, and support for the engineering platform." },
      { property: "og:title", content: "Help — POLE X PRO" },
      { property: "og:description", content: "Documentation, workflow guides, and support for the engineering platform." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: () => (
    <div>
      <PageHeader eyebrow="Support" title="Help & documentation" description="Get up to speed with capture workflows, AI review, and reporting." />
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
        {[
          "Field capture workflow",
          "AI review mode",
          "Manual measurement tools",
          "Approving hybrid measurements",
          "Generating reports",
          "Company & role management",
        ].map((t) => (
          <Card key={t}>
            <div className="text-sm font-semibold">{t}</div>
            <div className="text-xs text-muted-foreground mt-1">Guide coming soon.</div>
          </Card>
        ))}
      </div>
    </div>
  ),
});
