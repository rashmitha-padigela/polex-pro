import { createFileRoute } from "@tanstack/react-router";
import { PageHeader, Card } from "@/components/ui-kit";

export const Route = createFileRoute("/_app/settings")({
  head: () => ({
    meta: [
      { title: "Settings — POLE X PRO" },
      { name: "description", content: "Workspace, company, and personal preferences." },
      { property: "og:title", content: "Settings — POLE X PRO" },
      { property: "og:description", content: "Workspace, company, and personal preferences." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: () => (
    <div>
      <PageHeader eyebrow="Preferences" title="Settings" description="Workspace, integrations, and personal preferences." />
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {[
          { title: "Company", body: "Manage your organization, branding, and members." },
          { title: "Units & measurement", body: "Feet, meters, and display precision." },
          { title: "AI models", body: "Configure detection thresholds and model presets." },
          { title: "Integrations", body: "Map providers, data sources, and export destinations." },
        ].map((s) => (
          <Card key={s.title}>
            <div className="text-sm font-semibold">{s.title}</div>
            <div className="text-xs text-muted-foreground mt-1">{s.body}</div>
          </Card>
        ))}
      </div>
    </div>
  ),
});
