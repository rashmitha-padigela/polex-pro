import { createFileRoute, Link } from "@tanstack/react-router";
import { PageHeader, Card } from "@/components/ui-kit";
import { FileText, Camera, ScanEye, Layers3, ShieldCheck, Download, ArrowRight } from "lucide-react";

export const Route = createFileRoute("/_app/reports")({
  head: () => ({
    meta: [
      { title: "Reports — POLE X PRO" },
      { name: "description", content: "Generate professional pole inspection, photo measurement, and engineering summary reports with process flow diagrams." },
      { property: "og:title", content: "Reports — POLE X PRO" },
      { property: "og:description", content: "Generate professional pole inspection, photo measurement, and engineering summary reports with process flow diagrams." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: Reports,
});

type FlowStep = {
  id: string;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  detail: string;
};

const WORK_FLOW: FlowStep[] = [
  { id: "capture", label: "Field Capture", icon: Camera, detail: "Photograph pole + attachments with GPS metadata." },
  { id: "analysis", label: "AI Analysis", icon: ScanEye, detail: "Vision model extracts framing, insulators, conductors." },
  { id: "design", label: "3D Model", icon: Layers3, detail: "Reconcile detections into the Pole Designer scene." },
  { id: "nesc", label: "NESC Check", icon: ShieldCheck, detail: "Run 250B/C/D concurrent loading + clearance rules." },
  { id: "report", label: "Report", icon: FileText, detail: "Compile per-pole PLA with pass/fail summary." },
  { id: "export", label: "Export", icon: Download, detail: "Deliver PDF + native PPLX round-trip envelope." },
];

function WorkFlowChart() {
  return (
    <div className="flex flex-wrap items-stretch gap-2 overflow-x-auto pb-2">
      {WORK_FLOW.map((s, i) => {
        const Icon = s.icon;
        return (
          <div key={s.id} className="flex items-stretch">
            <div className="w-40 rounded-lg border border-border bg-surface p-3 shadow-sm">
              <div className="flex items-center gap-2 mb-1.5">
                <span className="grid place-items-center w-7 h-7 rounded-md bg-primary/10 text-primary">
                  <Icon className="w-4 h-4" />
                </span>
                <div className="text-xs font-semibold">{s.label}</div>
              </div>
              <div className="text-[10px] leading-snug text-muted-foreground">{s.detail}</div>
            </div>
            {i < WORK_FLOW.length - 1 && (
              <div className="flex items-center px-1 text-muted-foreground">
                <ArrowRight className="w-4 h-4" />
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

function CableSequenceDiagram() {
  // Two-pole cable connection sequence visualized with SVG.
  return (
    <svg viewBox="0 0 640 220" className="w-full h-auto max-h-72" role="img" aria-label="Cable connection sequence between two poles">
      {/* Ground line */}
      <line x1="20" y1="200" x2="620" y2="200" stroke="currentColor" strokeOpacity="0.25" strokeDasharray="4 4" />
      {/* Pole A */}
      <rect x="110" y="40" width="10" height="170" fill="var(--foreground)" opacity="0.85" />
      {/* Crossarm A */}
      <rect x="60" y="60" width="110" height="6" fill="var(--foreground)" opacity="0.7" />
      {/* Insulators A */}
      {[70, 110, 150].map((x) => (
        <g key={`a-${x}`}>
          <rect x={x - 2} y={50} width="4" height="10" fill="var(--muted-foreground)" />
          <circle cx={x} cy={48} r="4" fill="var(--primary)" />
        </g>
      ))}
      {/* Pole B */}
      <rect x="520" y="40" width="10" height="170" fill="var(--foreground)" opacity="0.85" />
      {/* Crossarm B */}
      <rect x="470" y="60" width="110" height="6" fill="var(--foreground)" opacity="0.7" />
      {/* Insulators B */}
      {[480, 520, 560].map((x) => (
        <g key={`b-${x}`}>
          <rect x={x - 2} y={50} width="4" height="10" fill="var(--muted-foreground)" />
          <circle cx={x} cy={48} r="4" fill="var(--primary)" />
        </g>
      ))}
      {/* Conductors (phase A/B/C) with catenary sag */}
      {[
        { y: 48, color: "hsl(0 78% 55%)", label: "Phase A" },
        { y: 48, color: "hsl(220 78% 55%)", label: "Phase B", offset: 12 },
        { y: 48, color: "hsl(140 60% 45%)", label: "Phase C", offset: 24 },
      ].map((p, i) => {
        const y0 = p.y + (p.offset ?? 0);
        const midY = y0 + 32;
        const xs = [70, 480];
        const xe = [150, 560];
        return (
          <path
            key={p.label}
            d={`M ${xs[i]} ${y0} Q 320 ${midY} ${xe[i]} ${y0}`}
            fill="none"
            stroke={p.color}
            strokeWidth="2.2"
          />
        );
      })}
      {/* Labels */}
      <text x="115" y="30" textAnchor="middle" fontSize="11" fill="currentColor" fontWeight="600">Pole A</text>
      <text x="525" y="30" textAnchor="middle" fontSize="11" fill="currentColor" fontWeight="600">Pole B</text>
      <text x="320" y="115" textAnchor="middle" fontSize="10" fill="currentColor" opacity="0.7">
        Cross-arm insulators → conductor → cross-arm insulators
      </text>
      <text x="320" y="130" textAnchor="middle" fontSize="9" fill="currentColor" opacity="0.55">
        Phases A / B / C connected in matching slot order
      </text>
    </svg>
  );
}

function Reports() {
  return (
    <div>
      <PageHeader
        eyebrow="Documentation"
        title="Reports"
        description="Pole inspection, measurement, equipment, and NESC pass/fail engineering summary reports."
      />

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <Card className="lg:col-span-2">
          <div className="text-sm font-semibold mb-2">Work process flow</div>
          <p className="text-xs text-muted-foreground mb-3">
            End-to-end pipeline from field capture to signed report — every report generated by the platform follows this sequence.
          </p>
          <WorkFlowChart />
        </Card>

        <Card>
          <div className="text-sm font-semibold mb-2">Available reports</div>
          <ul className="space-y-2 text-xs">
            <li className="flex items-start gap-2">
              <FileText className="w-3.5 h-3.5 mt-0.5 text-primary" />
              <div>
                <div className="font-medium">NESC Pass/Fail PLA</div>
                <div className="text-muted-foreground">Per-pole loading analysis with concurrent 250B/C/D matrix.</div>
              </div>
            </li>
            <li className="flex items-start gap-2">
              <FileText className="w-3.5 h-3.5 mt-0.5 text-primary" />
              <div>
                <div className="font-medium">Photo measurement</div>
                <div className="text-muted-foreground">AI-extracted attachment heights + clearance findings.</div>
              </div>
            </li>
            <li className="flex items-start gap-2">
              <FileText className="w-3.5 h-3.5 mt-0.5 text-primary" />
              <div>
                <div className="font-medium">Equipment inventory</div>
                <div className="text-muted-foreground">Poles, transformers, guys, risers and equipment counts.</div>
              </div>
            </li>
          </ul>
          <Link
            to="/pole-designer"
            className="mt-4 inline-flex items-center gap-1.5 text-xs font-medium text-primary hover:underline"
          >
            Generate NESC PDF <ArrowRight className="w-3 h-3" />
          </Link>
        </Card>

        <Card className="lg:col-span-3">
          <div className="text-sm font-semibold mb-2">Cable connection sequence</div>
          <p className="text-xs text-muted-foreground mb-3">
            Conductors run from cross-arm insulators on the first pole to matching cross-arm insulators on the next pole, phase-for-phase.
            Cross-arms auto-align perpendicular to the cable direction so the visual matches the reference design.
          </p>
          <CableSequenceDiagram />
        </Card>
      </div>
    </div>
  );
}
