// Interactive Clearance Measurement Tool.
//
// Full workflow: user picks a conductor, chooses a clearance type, and the
// engine returns a real-time 3D measurement with NESC required minimum and
// PASS/FAIL. Also shows a live grid of all auto-computed clearances plus a
// schematic dimension-line visualization for the selected measurement.

import { useMemo, useState, useCallback } from "react";
import { X, Ruler, Download, FileSpreadsheet, RefreshCw, CheckCircle2, AlertTriangle, XCircle, HelpCircle } from "lucide-react";
import type { PoleState, Span } from "@/components/pole-designer/types";
import type { ClearanceSurface } from "@/components/pole-designer/nesc";
import {
  computeAllClearances, measureWireToWire, measureWireToPole, measureWireToAttachment, measureWireToPoint,
  CLEARANCE_KIND_LABEL, type ClearanceKind, type Measurement,
} from "@/lib/clearance";
import { exportClearancePdf, exportClearanceCsv, type ClearanceReportMeta } from "@/lib/pdf/clearance-report";
import { cn } from "@/lib/utils";
import { toast } from "sonner";

interface Props {
  poles: PoleState[];
  spans: Span[];
  onClose: () => void;
  project?: string;
  engineer?: string;
}

const KIND_ORDER: ClearanceKind[] = [
  "wire_to_ground", "wire_to_wire", "wire_to_pole", "wire_to_crossarm",
  "wire_to_transformer", "wire_to_building", "wire_to_tree", "wire_to_road",
  "wire_to_communication", "wire_to_neutral", "wire_to_secondary", "custom",
];

const KIND_TO_ATTACHMENT: Partial<Record<ClearanceKind, { kinds: string[]; req_ft: number; rule: string }>> = {
  wire_to_crossarm:    { kinds: ["crossarm"],     req_ft: 3.0, rule: "NESC 235B" },
  wire_to_transformer: { kinds: ["transformer"],  req_ft: 5.0, rule: "NESC 238" },
};

export function ClearanceTool({ poles, spans, onClose, project = "Pole Line Design", engineer = "Engineer" }: Props) {
  const [surface, setSurface] = useState<ClearanceSurface>("road_truck");
  const [selectedSpanId, setSelectedSpanId] = useState<string | null>(spans[0]?.id ?? null);
  const [kind, setKind] = useState<ClearanceKind>("wire_to_ground");
  const [secondaryId, setSecondaryId] = useState<string>("");
  const [custom, setCustom] = useState({ required_ft: 5, note: "Custom target", x: 0, y: 0, z: 0 });
  const [refreshTick, setRefreshTick] = useState(0);

  const ctx = useMemo(() => ({ poles, spans, surface }), [poles, spans, surface]);
  const auto = useMemo(() => computeAllClearances(ctx), [ctx, refreshTick]);

  const selectedSpan = spans.find((s) => s.id === selectedSpanId) ?? null;

  const singleMeasurement = useMemo<Measurement | null>(() => {
    if (!selectedSpan) return null;
    if (kind === "wire_to_ground") {
      return auto.find((m) => m.kind === "wire_to_ground" && m.spanId === selectedSpan.id) ?? null;
    }
    if (kind === "wire_to_wire") {
      const other = spans.find((s) => s.id === secondaryId);
      if (!other) return null;
      return measureWireToWire(ctx, selectedSpan, other);
    }
    if (kind === "wire_to_pole") {
      const pole = poles.find((p) => p.id === secondaryId);
      if (!pole) return null;
      return measureWireToPole(ctx, selectedSpan, pole.id);
    }
    if (kind === "wire_to_crossarm" || kind === "wire_to_transformer") {
      // secondaryId encodes "poleId::attachmentId"
      const [poleId, attId] = (secondaryId || "").split("::");
      if (!poleId || !attId) return null;
      const spec = KIND_TO_ATTACHMENT[kind]!;
      return measureWireToAttachment(ctx, selectedSpan, poleId, attId, kind, spec.req_ft, spec.rule);
    }
    if (kind === "wire_to_neutral" || kind === "wire_to_secondary" || kind === "wire_to_communication") {
      const other = spans.find((s) => s.id === secondaryId);
      if (!other) return null;
      return measureWireToWire(ctx, selectedSpan, other);
    }
    if (kind === "wire_to_building" || kind === "wire_to_tree" || kind === "wire_to_road") {
      const req = kind === "wire_to_building" ? 7.5 : kind === "wire_to_tree" ? 3.0 : 15.5;
      const rule = kind === "wire_to_building" ? "NESC 234C" : kind === "wire_to_tree" ? "NESC 218" : "NESC 232";
      return measureWireToPoint(ctx, selectedSpan,
        { x: custom.x, y: custom.y, z: custom.z, label: CLEARANCE_KIND_LABEL[kind] },
        kind, req, rule, CLEARANCE_KIND_LABEL[kind]);
    }
    if (kind === "custom") {
      return measureWireToPoint(ctx, selectedSpan,
        { x: custom.x, y: custom.y, z: custom.z, label: custom.note },
        kind, custom.required_ft, "Custom", custom.note);
    }
    return null;
  }, [ctx, kind, selectedSpan, secondaryId, custom, spans, poles, auto]);

  const allMeasurements = useMemo(() => {
    if (singleMeasurement && !auto.find((a) => a.id === singleMeasurement.id)) {
      return [singleMeasurement, ...auto];
    }
    return auto;
  }, [auto, singleMeasurement]);

  const reportMeta: ClearanceReportMeta = {
    project, drawingNumber: `CL-${new Date().toISOString().slice(0, 10)}`,
    engineer, date: new Date().toLocaleDateString(),
  };

  const download = (blob: Blob, filename: string) => {
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url; a.download = filename; a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const exportPdf = useCallback(() => {
    download(exportClearancePdf(allMeasurements, reportMeta), `clearance-report-${Date.now()}.pdf`);
    toast.success("Clearance PDF exported");
  }, [allMeasurements, reportMeta]);
  const exportCsv = useCallback(() => {
    download(exportClearanceCsv(allMeasurements, reportMeta), `clearance-report-${Date.now()}.csv`);
    toast.success("Clearance CSV exported (opens in Excel)");
  }, [allMeasurements, reportMeta]);

  return (
    <div role="dialog" aria-modal="true" className="fixed inset-0 z-50 bg-background/95 backdrop-blur flex flex-col">
      {/* Header */}
      <div className="flex items-center justify-between border-b border-border px-5 py-3">
        <div className="flex items-center gap-2">
          <Ruler className="w-4 h-4 text-primary" />
          <h2 className="text-sm font-semibold">Clearance Measurement Tool</h2>
          <span className="text-[11px] text-muted-foreground">NESC 2017/2023 · real-time engineering</span>
        </div>
        <div className="flex items-center gap-2">
          <button onClick={() => setRefreshTick((t) => t + 1)} className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs border border-border hover:bg-accent">
            <RefreshCw className="w-3.5 h-3.5" /> Recalculate
          </button>
          <button onClick={exportCsv} className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs border border-border hover:bg-accent">
            <FileSpreadsheet className="w-3.5 h-3.5" /> CSV / Excel
          </button>
          <button onClick={exportPdf} className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-medium bg-primary text-primary-foreground hover:bg-primary-hover">
            <Download className="w-3.5 h-3.5" /> PDF Report
          </button>
          <button onClick={onClose} className="p-1.5 rounded-md hover:bg-accent"><X className="w-4 h-4" /></button>
        </div>
      </div>

      {/* Body */}
      <div className="flex-1 grid grid-cols-12 gap-3 p-4 overflow-hidden">
        {/* Left: workflow */}
        <div className="col-span-3 flex flex-col gap-3 overflow-y-auto pr-1">
          <Card title="1. Pick conductor / span">
            <select value={selectedSpanId ?? ""} onChange={(e) => setSelectedSpanId(e.target.value)} className={inputCx}>
              <option value="">— select span —</option>
              {spans.map((s) => {
                const pa = poles.find((p) => p.id === s.fromPoleId)?.label ?? "?";
                const pb = poles.find((p) => p.id === s.toPoleId)?.label ?? "?";
                return <option key={s.id} value={s.id}>{pa}→{pb} · {s.conductorType} {s.size}</option>;
              })}
            </select>
            {spans.length === 0 && <p className="text-[11px] text-warning mt-2">No spans yet — create at least one to measure clearances.</p>}
          </Card>

          <Card title="2. Clearance type">
            <div className="grid grid-cols-2 gap-1.5">
              {KIND_ORDER.map((k) => (
                <button key={k} onClick={() => setKind(k)} className={cn(
                  "px-2 py-1.5 rounded-md text-[11px] text-left border",
                  kind === k ? "border-primary bg-primary/10 text-primary" : "border-border hover:bg-accent",
                )}>{CLEARANCE_KIND_LABEL[k]}</button>
              ))}
            </div>
          </Card>

          {kind === "wire_to_ground" && (
            <Card title="3. Ground surface">
              <select value={surface} onChange={(e) => setSurface(e.target.value as ClearanceSurface)} className={inputCx}>
                <option value="road_truck">Road / Truck</option>
                <option value="residential_drive">Residential Drive</option>
                <option value="pedestrian">Pedestrian</option>
                <option value="fields">Fields</option>
                <option value="railroad">Railroad</option>
                <option value="water_no_sail">Water (no sail)</option>
                <option value="oversize_vehicle">Oversize Vehicle</option>
              </select>
            </Card>
          )}

          {(kind === "wire_to_wire" || kind === "wire_to_neutral" || kind === "wire_to_secondary" || kind === "wire_to_communication") && (
            <Card title="3. Second conductor">
              <select value={secondaryId} onChange={(e) => setSecondaryId(e.target.value)} className={inputCx}>
                <option value="">— select span —</option>
                {spans.filter((s) => s.id !== selectedSpanId).map((s) => {
                  const pa = poles.find((p) => p.id === s.fromPoleId)?.label ?? "?";
                  const pb = poles.find((p) => p.id === s.toPoleId)?.label ?? "?";
                  return <option key={s.id} value={s.id}>{pa}→{pb} · {s.conductorType} {s.size}</option>;
                })}
              </select>
            </Card>
          )}

          {kind === "wire_to_pole" && (
            <Card title="3. Target pole">
              <select value={secondaryId} onChange={(e) => setSecondaryId(e.target.value)} className={inputCx}>
                <option value="">— select pole —</option>
                {poles.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
              </select>
            </Card>
          )}

          {(kind === "wire_to_crossarm" || kind === "wire_to_transformer") && (
            <Card title="3. Target attachment">
              <select value={secondaryId} onChange={(e) => setSecondaryId(e.target.value)} className={inputCx}>
                <option value="">— select —</option>
                {poles.flatMap((p) => p.attachments.filter((a) => KIND_TO_ATTACHMENT[kind]!.kinds.includes(a.kind)).map((a) => (
                  <option key={`${p.id}::${a.id}`} value={`${p.id}::${a.id}`}>{p.label} · {a.name}</option>
                )))}
              </select>
            </Card>
          )}

          {(kind === "wire_to_building" || kind === "wire_to_tree" || kind === "wire_to_road" || kind === "custom") && (
            <Card title="3. Target point (ft)">
              <div className="grid grid-cols-3 gap-1.5">
                <Labeled label="X"><input type="number" value={custom.x} onChange={(e) => setCustom({ ...custom, x: +e.target.value })} className={inputCx} /></Labeled>
                <Labeled label="Y (elev)"><input type="number" value={custom.y} onChange={(e) => setCustom({ ...custom, y: +e.target.value })} className={inputCx} /></Labeled>
                <Labeled label="Z"><input type="number" value={custom.z} onChange={(e) => setCustom({ ...custom, z: +e.target.value })} className={inputCx} /></Labeled>
              </div>
              {kind === "custom" && (
                <div className="mt-2 grid grid-cols-2 gap-1.5">
                  <Labeled label="Required (ft)"><input type="number" step={0.1} value={custom.required_ft} onChange={(e) => setCustom({ ...custom, required_ft: +e.target.value })} className={inputCx} /></Labeled>
                  <Labeled label="Note"><input value={custom.note} onChange={(e) => setCustom({ ...custom, note: e.target.value })} className={inputCx} /></Labeled>
                </div>
              )}
            </Card>
          )}
        </div>

        {/* Center: measurement visualization */}
        <div className="col-span-6 flex flex-col gap-3 overflow-hidden">
          <Card title="Live measurement">
            {singleMeasurement ? (
              <MeasurementView m={singleMeasurement} />
            ) : (
              <p className="text-xs text-muted-foreground">Pick a conductor and clearance type to see a live measurement.</p>
            )}
          </Card>
          <Card title="Auto-computed clearances (all wire-to-ground + shared-pole wire-to-wire)">
            <div className="max-h-[38vh] overflow-y-auto">
              <table className="w-full text-[11px]">
                <thead className="text-left text-muted-foreground sticky top-0 bg-surface">
                  <tr>
                    <th className="py-1 pr-2">Type</th>
                    <th className="py-1 pr-2">Primary</th>
                    <th className="py-1 pr-2">Target</th>
                    <th className="py-1 pr-2 text-right">Req</th>
                    <th className="py-1 pr-2 text-right">Meas</th>
                    <th className="py-1 pr-2 text-right">Δ</th>
                    <th className="py-1 pr-2">Status</th>
                  </tr>
                </thead>
                <tbody>
                  {allMeasurements.map((m) => (
                    <tr key={m.id} className="border-t border-border/50">
                      <td className="py-1 pr-2 whitespace-nowrap">{CLEARANCE_KIND_LABEL[m.kind]}</td>
                      <td className="py-1 pr-2">{m.primaryLabel}</td>
                      <td className="py-1 pr-2">{m.targetLabel}</td>
                      <td className="py-1 pr-2 text-right">{m.required_ft != null ? m.required_ft.toFixed(2) : "—"}</td>
                      <td className="py-1 pr-2 text-right font-medium">{m.measured_ft.toFixed(2)}</td>
                      <td className="py-1 pr-2 text-right">{m.required_ft != null ? (m.measured_ft - m.required_ft).toFixed(2) : "—"}</td>
                      <td className="py-1 pr-2"><StatusBadge status={m.status} /></td>
                    </tr>
                  ))}
                  {allMeasurements.length === 0 && (
                    <tr><td colSpan={7} className="py-3 text-center text-muted-foreground">No measurements yet.</td></tr>
                  )}
                </tbody>
              </table>
            </div>
          </Card>
        </div>

        {/* Right: summary */}
        <div className="col-span-3 flex flex-col gap-3 overflow-y-auto">
          <SummaryCard measurements={allMeasurements} />
          <Card title="Report metadata">
            <div className="grid gap-1.5 text-xs">
              <Row k="Project" v={reportMeta.project} />
              <Row k="Drawing #" v={reportMeta.drawingNumber} />
              <Row k="Engineer" v={reportMeta.engineer} />
              <Row k="Date" v={reportMeta.date} />
            </div>
          </Card>
          <Card title="Applied NESC rules">
            <ul className="text-[11px] space-y-1">
              {Array.from(new Set(allMeasurements.map((m) => m.nescRule))).map((r) => (
                <li key={r} className="text-muted-foreground">• {r}</li>
              ))}
              {allMeasurements.length === 0 && <li className="text-muted-foreground">—</li>}
            </ul>
          </Card>
        </div>
      </div>
    </div>
  );
}

const inputCx = "w-full text-xs border border-border rounded-md px-2 py-1 bg-background";

function Card({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="rounded-lg border border-border bg-surface p-3">
      <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground mb-2">{title}</h3>
      {children}
    </div>
  );
}
function Labeled({ label, children }: { label: string; children: React.ReactNode }) {
  return <label className="text-[10px] text-muted-foreground block">{label}{children}</label>;
}
function Row({ k, v }: { k: string; v: string }) {
  return <div className="flex justify-between gap-2"><span className="text-muted-foreground">{k}</span><span className="font-medium">{v}</span></div>;
}
function StatusBadge({ status }: { status: Measurement["status"] }) {
  const map = {
    pass: { icon: CheckCircle2, cls: "bg-success/15 text-success", label: "PASS" },
    warn: { icon: AlertTriangle, cls: "bg-warning/15 text-warning", label: "WARN" },
    fail: { icon: XCircle, cls: "bg-destructive/15 text-destructive", label: "FAIL" },
    needs_review: { icon: HelpCircle, cls: "bg-warning/20 text-warning", label: "NEEDS REVIEW" },
  } as const;
  const { icon: Icon, cls, label } = map[status];
  return <span className={cn("inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-semibold", cls)}><Icon className="w-3 h-3" /> {label}</span>;
}
function SummaryCard({ measurements }: { measurements: Measurement[] }) {
  const fails = measurements.filter((m) => m.status === "fail").length;
  const warns = measurements.filter((m) => m.status === "warn").length;
  const review = measurements.filter((m) => m.status === "needs_review").length;
  const pass = measurements.filter((m) => m.status === "pass").length;
  // An undetermined measurement blocks an overall PASS.
  const overall = fails > 0 ? "FAIL" : review > 0 ? "NEEDS REVIEW" : warns > 0 ? "REVIEW" : "PASS";
  const cls = fails > 0 ? "bg-destructive text-destructive-foreground"
    : review > 0 || warns > 0 ? "bg-warning text-warning-foreground"
    : "bg-success text-success-foreground";
  return (
    <div className="rounded-lg border border-border overflow-hidden">
      <div className={cn("px-3 py-3 text-center", cls)}>
        <div className="text-[10px] uppercase tracking-widest opacity-80">Overall Status</div>
        <div className="text-2xl font-bold">{overall}</div>
      </div>
      <div className="grid grid-cols-4 divide-x divide-border text-center text-xs">
        <div className="py-2"><div className="text-success font-bold text-lg">{pass}</div><div className="text-muted-foreground">Pass</div></div>
        <div className="py-2"><div className="text-warning font-bold text-lg">{warns}</div><div className="text-muted-foreground">Warn</div></div>
        <div className="py-2"><div className="text-warning font-bold text-lg">{review}</div><div className="text-muted-foreground">Review</div></div>
        <div className="py-2"><div className="text-destructive font-bold text-lg">{fails}</div><div className="text-muted-foreground">Fail</div></div>
      </div>
    </div>
  );
}


// ---------- Schematic dimension-line visualization for one measurement ----------
function MeasurementView({ m }: { m: Measurement }) {
  // Simple 2D projection: horizontal = distance along a-b vector, vertical = y.
  const dx = m.b.x - m.a.x, dz = m.b.z - m.a.z;
  const horiz = Math.hypot(dx, dz);
  const verticalDiff = m.b.y - m.a.y;
  const W = 640, H = 220, pad = 40;
  const range = Math.max(horiz, Math.abs(verticalDiff), 5) * 1.2;
  const scale = (Math.min(W, H) - pad * 2) / range;
  const cx = W / 2, cy = H / 2;
  const ax = cx - (horiz * scale) / 2;
  const ay = cy - (verticalDiff * scale) / 2;
  const bx = ax + horiz * scale;
  const by = ay + verticalDiff * scale;
  const color = m.status === "fail" ? "#dc2626" : m.status === "warn" ? "#d97706" : "#16a34a";

  return (
    <div className="grid grid-cols-5 gap-3">
      <div className="col-span-3">
        <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-auto bg-background rounded border border-border">
          <defs>
            <marker id="arrow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
              <path d="M 0 0 L 10 5 L 0 10 z" fill={color} />
            </marker>
          </defs>
          {/* Extension lines */}
          <line x1={ax} y1={ay} x2={ax} y2={H - pad / 2} stroke="#94a3b8" strokeDasharray="3 3" strokeWidth={1} />
          <line x1={bx} y1={by} x2={bx} y2={H - pad / 2} stroke="#94a3b8" strokeDasharray="3 3" strokeWidth={1} />
          {/* Object A */}
          <circle cx={ax} cy={ay} r={6} fill="#1e293b" />
          <text x={ax} y={ay - 10} fontSize={10} fontFamily="var(--font-sans)" fill="#0f172a" textAnchor="middle" fontWeight={600}>{m.a.label ?? "A"}</text>
          {/* Object B */}
          <circle cx={bx} cy={by} r={6} fill="#1e293b" />
          <text x={bx} y={by + 18} fontSize={10} fontFamily="var(--font-sans)" fill="#0f172a" textAnchor="middle" fontWeight={600}>{m.b.label ?? "B"}</text>
          {/* Dimension line */}
          <line x1={ax} y1={ay} x2={bx} y2={by} stroke={color} strokeWidth={2} markerStart="url(#arrow)" markerEnd="url(#arrow)" />
          {/* Label */}
          <rect x={(ax + bx) / 2 - 60} y={(ay + by) / 2 - 14} width={120} height={22} rx={4} fill="white" stroke={color} />
          <text x={(ax + bx) / 2} y={(ay + by) / 2 + 1} fontSize={10.5} fontFamily="var(--font-mono)" fontWeight={600} fill={color} textAnchor="middle">
            {m.measured_ft.toFixed(2)} ft
          </text>
        </svg>
      </div>
      <div className="col-span-2 space-y-2 text-xs">
        <div className="p-2 rounded border border-border bg-background">
          <div className="text-[10px] uppercase text-muted-foreground">Type</div>
          <div className="font-semibold">{CLEARANCE_KIND_LABEL[m.kind]}</div>
        </div>
        <div className="grid grid-cols-2 gap-2">
          <div className="p-2 rounded border border-border bg-background">
            <div className="text-[10px] uppercase text-muted-foreground">Required</div>
            <div className="text-lg font-bold">{m.required_ft != null ? `${m.required_ft.toFixed(2)} ft` : "—"}</div>
          </div>
          <div className="p-2 rounded border border-border bg-background">
            <div className="text-[10px] uppercase text-muted-foreground">Measured</div>
            <div className="text-lg font-bold" style={{ color }}>{m.measured_ft.toFixed(2)} ft</div>
          </div>
        </div>
        <div className="p-2 rounded" style={{ background: color + "22", color }}>
          <div className="text-[10px] uppercase opacity-80">Status</div>
          <div className="font-bold text-base">{m.status.toUpperCase()}</div>
        </div>
        <div className="p-2 rounded border border-border bg-background">
          <div className="text-[10px] uppercase text-muted-foreground">NESC Reference</div>
          <div className="font-medium">{m.nescRule}</div>
        </div>
      </div>
    </div>
  );
}
