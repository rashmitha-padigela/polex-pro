import { createFileRoute } from "@tanstack/react-router";
import { PageHeader, EmptyState } from "@/components/ui-kit";
import { ScanEye } from "lucide-react";

export const Route = createFileRoute("/_app/analysis")({
  head: () => ({
    meta: [
      { title: "Photo Analysis — POLE X PRO" },
      { name: "description", content: "AI photo analysis workspace: object detection, measurements, and engineer review." },
      { property: "og:title", content: "Photo Analysis — POLE X PRO" },
      { property: "og:description", content: "AI photo analysis workspace: object detection, measurements, and engineer review." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: () => (
    <div>
      <PageHeader eyebrow="AI workflow" title="Photo analysis" description="AI-detected objects, bounding boxes, and estimated measurements awaiting engineer review." />
      <EmptyState icon={ScanEye} title="No analyses yet" description="Upload photos from the Capture screen to begin AI analysis." />
    </div>
  ),
});
