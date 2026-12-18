import { Switch } from "@/components/ui/switch";
import { cn } from "@/lib/utils";
import { defaultCalibrationStick, fitCalibrationStick, validateCalibrationStick, type CalibrationMountPosition, type CalibrationStickConfig } from "@/lib/pole-design/calibration-stick";
import { aboveGroundHeight, type PoleState } from "./types";

const inp = "h-7 w-full rounded border border-border bg-background px-1.5 text-[11px]";
const M = 0.3048;

export function CalibrationStickPanel({ pole, onChange }: { pole: PoleState; onChange: (s: CalibrationStickConfig) => void }) {
  const stick = pole.calibrationStick ?? defaultCalibrationStick();
  const above = aboveGroundHeight(pole);
  const r = validateCalibrationStick(stick, above);
  const k = stick.units === "m" ? M : 1;
  const commit = (patch: Partial<CalibrationStickConfig>) => {
    const next = { ...stick, ...patch };
    const v = validateCalibrationStick(next, above);
    onChange({ ...next, status: next.enabled ? v.status : "uncalibrated", calibrationOffset_ft: v.offset_ft });
  };
  const len = (key: "length_ft" | "mountingHeight_ft" | "referenceMeasurement_ft", label: string) => (
    <label className="space-y-0.5"><span className="text-muted-foreground">{label} ({stick.units})</span>
      <input type="number" step="0.01" className={inp} value={Number.isFinite(stick[key]) ? +(stick[key] * k).toFixed(3) : ""}
        onChange={e => commit({ [key]: e.target.value.trim() === "" ? NaN : Number(e.target.value) / k })} /></label>
  );
  const badge = !stick.enabled ? ["OFF", "bg-muted text-muted-foreground"] : r.status === "calibrated" ? ["CALIBRATED", "bg-success/15 text-success"] : r.status === "warning" ? ["WARNING", "bg-warning/15 text-warning"] : ["ERROR", "bg-destructive/15 text-destructive"];
  return (
    <details id={`calibration-stick-${pole.id}`} className="mt-3 rounded-md border border-border bg-card/60" open>
      <summary className="flex cursor-pointer items-center gap-2 px-2 py-1.5 text-xs font-semibold">Calibration Stick
        <span className={cn("ml-auto rounded px-1.5 py-0.5 text-[10px] font-bold", badge[1])}>{badge[0]}</span></summary>
      <div className="space-y-2 px-2 pb-2 text-[11px]">
        <label className="flex items-center gap-2"><Switch checked={stick.enabled} onCheckedChange={enabled => { const fitted = fitCalibrationStick({ ...stick, enabled }, above); const v = validateCalibrationStick(fitted, above); onChange({ ...fitted, status: enabled ? v.status : "uncalibrated", calibrationOffset_ft: v.offset_ft }); }} aria-label="Calibration Stick ON / OFF" />
          <span>Calibration Stick {stick.enabled ? "ON" : "OFF"}</span></label>
        {stick.enabled && <>
          <div className="grid grid-cols-2 gap-2">
            {len("length_ft", "Length")}
            {len("mountingHeight_ft", "Mounting height")}
            {len("referenceMeasurement_ft", "Reference measurement")}
            <label className="space-y-0.5"><span className="text-muted-foreground">Tare weight (lb)</span>
              <input type="number" step="0.1" className={inp} value={Number.isFinite(stick.stickWeight_lb) ? stick.stickWeight_lb : ""} onChange={e => commit({ stickWeight_lb: e.target.value.trim() === "" ? NaN : Number(e.target.value) })} /></label>
            <label className="space-y-0.5"><span className="text-muted-foreground">Mounting position</span>
              <select className={inp} value={stick.mountingPosition} onChange={e => commit({ mountingPosition: e.target.value as CalibrationMountPosition })}>
                <option value="base_ground">Base / ground</option><option value="mid_bracket">Mid bracket</option><option value="custom_datum">Custom datum</option></select></label>
            <label className="space-y-0.5"><span className="text-muted-foreground">Units</span>
              <select className={inp} value={stick.units} onChange={e => commit({ units: e.target.value as "ft" | "m" })}><option value="ft">ft</option><option value="m">m</option></select></label>
          </div>
          <button type="button" className="h-7 w-full rounded border border-border px-2 text-[11px] hover:bg-accent" onClick={() => onChange(fitCalibrationStick({ ...stick, mountingHeight_ft: Number.isFinite(stick.mountingHeight_ft) && stick.mountingHeight_ft >= 0 ? stick.mountingHeight_ft : 0, length_ft: stick.length_ft > 0 ? stick.length_ft : Math.min(10, above) }, above))}>Fit to pole height ({above.toFixed(1)} ft above ground)</button>
          <label className="block space-y-0.5"><span className="text-muted-foreground">Notes</span>
            <input className={inp} value={stick.notes ?? ""} onChange={e => commit({ notes: e.target.value })} /></label>
          <div className="rounded bg-muted/50 px-2 py-1">Offset {r.status === "error" ? "—" : `${(r.offset_ft * k).toFixed(3)} ${stick.units}`} · {r.status === "calibrated" ? "datum correction active on clearances" : "no correction applied"} · {Number.isFinite(stick.stickWeight_lb) ? stick.stickWeight_lb : "?"} lb dead load included</div>
          {[...r.errors, ...r.warnings].map(m => <p key={m} className={r.errors.includes(m) ? "text-destructive" : "text-warning"}>{m}</p>)}
        </>}
      </div>
    </details>
  );
}
