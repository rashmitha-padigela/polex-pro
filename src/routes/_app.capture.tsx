import { createFileRoute } from "@tanstack/react-router";
import { PageHeader, Card } from "@/components/ui-kit";
import { Camera, Image as ImageIcon, Aperture, Zap } from "lucide-react";

export const Route = createFileRoute("/_app/capture")({
  head: () => ({
    meta: [
      { title: "Capture — POLE X PRO" },
      { name: "description", content: "Capture photos of utility poles from the field for AI analysis and measurement." },
      { property: "og:title", content: "Capture — POLE X PRO" },
      { property: "og:description", content: "Capture photos of utility poles from the field for AI analysis and measurement." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: Capture,
});

function Capture() {
  return (
    <div>
      <PageHeader
        eyebrow="Field capture"
        title="Photo capture workstation"
        description="Capture pole photos from the field or upload from device. AI analysis begins the moment a photo lands."
      />

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <Card className="lg:col-span-2 aspect-[4/3] flex items-center justify-center bg-foreground/95 text-primary-foreground border-foreground/20">
          <div className="text-center">
            <div className="mx-auto grid place-items-center w-14 h-14 rounded-full bg-primary-foreground/10">
              <Camera className="w-7 h-7" />
            </div>
            <div className="mt-4 text-sm font-medium text-primary-foreground/80">Camera preview</div>
            <div className="mt-1 text-xs text-primary-foreground/55">Grant camera access to begin capture</div>
            <button className="mt-6 inline-flex items-center gap-1.5 rounded-full bg-primary px-4 py-2 text-sm font-medium">
              <Aperture className="w-4 h-4" /> Start camera
            </button>
          </div>
        </Card>

        <div className="space-y-4">
          <Card>
            <div className="text-xs uppercase tracking-wide text-muted-foreground">Session</div>
            <div className="mt-2 text-lg font-semibold">Untitled capture</div>
            <div className="mt-3 space-y-2 text-sm">
              <div className="flex justify-between"><span className="text-muted-foreground">Project</span><span>—</span></div>
              <div className="flex justify-between"><span className="text-muted-foreground">Pole ID</span><span>—</span></div>
              <div className="flex justify-between"><span className="text-muted-foreground">GPS</span><span>Locating…</span></div>
            </div>
          </Card>

          <Card>
            <div className="text-xs uppercase tracking-wide text-muted-foreground">Category</div>
            <div className="mt-3 grid grid-cols-2 gap-2">
              {["Front", "Side", "Equipment", "Damage"].map((c) => (
                <button
                  key={c}
                  className="rounded-lg border border-border px-3 py-2 text-sm font-medium hover:bg-accent"
                >
                  {c}
                </button>
              ))}
            </div>
          </Card>

          <Card>
            <div className="flex items-center gap-2 text-xs font-medium text-primary">
              <Zap className="w-4 h-4" /> AI Mode enabled
            </div>
            <p className="mt-2 text-xs text-muted-foreground">
              Photos are automatically analyzed for pole, transformer, crossarm, insulators, and 15+ other objects.
            </p>
          </Card>

          <button className="w-full inline-flex items-center justify-center gap-2 rounded-lg border border-border bg-surface px-4 py-2.5 text-sm font-medium hover:bg-accent">
            <ImageIcon className="w-4 h-4" /> Upload from gallery
          </button>
        </div>
      </div>
    </div>
  );
}
