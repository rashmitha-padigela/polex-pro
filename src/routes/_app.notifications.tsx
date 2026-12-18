import { createFileRoute } from "@tanstack/react-router";
import { PageHeader, EmptyState } from "@/components/ui-kit";
import { Bell } from "lucide-react";

export const Route = createFileRoute("/_app/notifications")({
  head: () => ({
    meta: [
      { title: "Notifications — POLE X PRO" },
      { name: "description", content: "AI analysis alerts, project assignments, and review requests." },
      { property: "og:title", content: "Notifications — POLE X PRO" },
      { property: "og:description", content: "AI analysis alerts, project assignments, and review requests." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: () => (
    <div>
      <PageHeader eyebrow="Activity" title="Notifications" description="AI analysis completions, project assignments, and review requests." />
      <EmptyState icon={Bell} title="No notifications" description="You're all caught up. Notifications appear here in real time." />
    </div>
  ),
});
