import { summarizeCrossings, type CrossingClearance } from "@/lib/plan-profile/crossings";
import { formatLength, type UnitFormat } from "@/lib/units";
import type { AutoClearanceStatus } from "@/lib/plan-profile/clearances";
import { Button } from "@/components/ui/button";

const STATUS_CLASS: Record<AutoClearanceStatus, string> = {
  pass: "text-success", warn: "text-warning", fail: "font-semibold text-destructive", needs_review: "text-muted-foreground",
};
const STATUS_LABEL: Record<AutoClearanceStatus, string> = { pass: "PASS", warn: "WARN", fail: "FAIL", needs_review: "NOT VERIFIED" };

interface Props {
  crossings: CrossingClearance[];
  selectedId: string | null;
  onSelect(id: string | null): void;
  unitFormat: UnitFormat;
  hasPlanFrame: boolean;
  profileIssue?: string;
}

export function CrossingClearancePanel({ crossings, selectedId, onSelect, unitFormat, hasPlanFrame, profileIssue }: Props) {
  const summary = summarizeCrossings(crossings);
  const length = (value: number | null) => value == null ? "n/a" : formatLength(value, unitFormat);
  return <section className="border-b border-border px-3 py-2 text-[11px]" aria-label="Crossing Clearance results">
    <div className="mb-1 font-semibold uppercase tracking-wide">Crossing Clearance</div>
    <div className="mb-2 text-[10px] text-muted-foreground">All Cable Crossings &amp; 3D Proximity (D×T, D×D, T×T)</div>
    <div className="mb-1 grid grid-cols-4 gap-1 text-center">
      <div className="border border-border py-1"><div className="text-sm font-bold">{summary.locations}</div>Locations</div>
      <div className="border border-border py-1 text-success"><div className="text-sm font-bold">{summary.pass}</div>Pass</div>
      <div className="border border-border py-1 text-warning"><div className="text-sm font-bold">{summary.warn}</div>Warn</div>
      <div className="border border-border py-1 text-destructive"><div className="text-sm font-bold">{summary.fail}</div>Fail</div>
    </div>
    {summary.fail > 0 && <div className="mb-1 bg-destructive/10 px-1.5 py-1 text-destructive">⚠ {summary.fail} crossing wire pair{summary.fail === 1 ? "" : "s"} at or below the available requirement.</div>}
    {summary.review > 0 && <div className="mb-1 text-muted-foreground">{summary.review} wire pair{summary.review === 1 ? "" : "s"} NOT VERIFIED; missing inputs never produce a pass.</div>}
    {!hasPlanFrame ? <div className="py-1 text-muted-foreground">A real plan coordinate frame is required to locate crossings.</div> : crossings.length === 0 ? <div className="py-1 text-muted-foreground">No cable crossings or close 3D proximity conflicts detected.</div> : <div className="max-h-72 overflow-y-auto">
      {crossings.map((c, index) => <Button variant="ghost" key={c.id} aria-pressed={selectedId === c.id} className={`block h-auto w-full whitespace-normal rounded-none border-b border-border/60 px-0 py-1.5 text-left ${selectedId === c.id ? "bg-accent" : ""}`} onClick={() => onSelect(selectedId === c.id ? null : c.id)}>
        <div className="flex justify-between gap-2">
          <span className="truncate font-medium">X{index + 1} ({c.pairCategory}) · {c.upperFromLabel}→{c.upperToLabel} / {c.lowerFromLabel}→{c.lowerToLabel}</span>
          <span className={STATUS_CLASS[c.status]}>{STATUS_LABEL[c.status]}</span>
        </div>
        <div className="truncate text-[10px] text-foreground/80">
          Up: {c.upperLabel}{c.upperVoltage_kV != null ? ` (${c.upperVoltage_kV} kV)` : ""} · Low: {c.lowerLabel}{c.lowerVoltage_kV != null ? ` (${c.lowerVoltage_kV} kV)` : ""}
        </div>
        <div className="mt-0.5 grid grid-cols-2 gap-x-2 text-[10px] text-muted-foreground">
          <span>V-Clr {length(c.vertical_ft)}</span><span>Req V {length(c.requiredVertical_ft)}</span>
          <span>H-Sep {length(c.horizontal_ft)}</span><span>3D {length(c.distance3d_ft)}</span>
          <span>Up El {length(c.upperElevation_ft)}</span><span>Low El {length(c.lowerElevation_ft)}</span>
        </div>
        {selectedId === c.id && <div className="mt-1 space-y-0.5 text-[10px] text-muted-foreground">
          <div>Type: {c.crossingType === "proximity" ? "3D Close Proximity (non-intersecting)" : c.crossingType === "vertical_crossover" ? "Mid-span Vertical Crossover" : "Plan Intersection"} · Angle {c.angle_deg.toFixed(1)}°</div>
          <div>Location: X {c.worldX_ft.toFixed(2)} ft, Z {c.worldZ_ft.toFixed(2)} ft</div>
          <div>Upper station: {c.upperStation_ft == null ? "n/a" : c.upperStation_ft.toFixed(2)} ft</div>
          <div>Lower station: {c.lowerStation_ft == null ? "n/a" : c.lowerStation_ft.toFixed(2)} ft</div>
          {c.requiredHorizontal_ft != null && <div>Required H: {length(c.requiredHorizontal_ft)}</div>}
          {(c.upperSag_ft != null || c.lowerSag_ft != null) && <div>Sag: Up {length(c.upperSag_ft)} · Low {length(c.lowerSag_ft)}</div>}
          <div>{c.rule}</div>
          {c.reason && <div>{c.reason}</div>}
        </div>}
      </Button>)}
    </div>}
    <div className="mt-2 border-t border-border pt-1 text-[10px] text-muted-foreground">
      Clearances apply NESC Table 233-1, Rule 233B horizontal minimums, Rule 233C2a voltage adders (0.4 in/kV above 22 kV), and Rule 233C2b altitude corrections (&gt;3300 ft).
      {profileIssue ? " Crossing elevations and schedule remain visible on the Profile Sheet." : ""}
    </div>
  </section>;
}
