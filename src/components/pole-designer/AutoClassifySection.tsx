// Automatic ground / vegetation / building classification controls.
import { useState } from "react";
import { revertAutoClassification, runAutoClassification, updateSettings, usePointCloud } from "@/lib/pointcloud/store";
import { DEFAULT_AUTO } from "@/lib/pointcloud/auto-classify";

const NAMES: Record<number, string> = { 1: "Unclassified", 2: "Ground", 3: "Low veg.", 4: "Medium veg.", 5: "High veg.", 6: "Building" };

export function AutoClassifySection() {
  const s = usePointCloud();
  const [p, setP] = useState(DEFAULT_AUTO);
  const btn = "h-6 px-1.5 rounded border border-border hover:bg-accent disabled:opacity-50";
  const num = (k: keyof typeof p, label: string, step: number) => (
    <label className="flex items-center gap-1">{label}
      <input type="number" step={step} value={p[k]} onChange={(e) => setP({ ...p, [k]: +e.target.value })} className="h-5 w-14 rounded border border-border bg-background px-1" />
    </label>
  );
  const anyAuto = s.datasets.some((d) => d.conf);
  return (
    <div className="rounded border border-border p-2 space-y-1.5">
      <div className="font-semibold">Automatic classification</div>
      <div className="text-muted-foreground">Ground from a morphological filter, then vegetation vs building from the 3D shape around each point. Geometric rules, not a trained model — check flagged points before relying on the result.</div>
      <div className="flex flex-wrap gap-2 text-muted-foreground">
        {num("groundTol_m", "Ground tol. m", 0.05)}{num("maxWindow_m", "Largest building m", 1)}
        {num("minBuildingHeight_m", "Min building ht m", 0.5)}{num("reviewBelow", "Review below", 0.05)}
      </div>
      {s.datasets.map((d) => (
        <div key={d.id} className="space-y-0.5">
          <div className="flex items-center gap-1">
            <span className="truncate flex-1" title={d.name}>{d.name}</span>
            <button className={btn} disabled={!!s.busy} onClick={() => void runAutoClassification(d.id, p)}>{d.conf ? "Re-run" : "Classify"}</button>
            {d.classificationSource === "auto-classified" && <button className={btn} disabled={!!s.busy} onClick={() => void revertAutoClassification(d.id)} title="Restore the codes from the file">Revert</button>}
          </div>
          {d.autoSummary && (
            <div className="text-muted-foreground tabular-nums">
              {Object.entries(d.autoSummary.counts).map(([c, n]) => `${NAMES[+c] ?? c} ${((n / d.count) * 100).toFixed(1)}%`).join(" · ")}
              <div className="text-warning-foreground">{d.autoSummary.review.toLocaleString()} points ({((d.autoSummary.review / d.count) * 100).toFixed(1)}%) below {d.autoSummary.reviewBelow} confidence — flagged for review.{d.autoSummary.linear ? ` ${d.autoSummary.linear.toLocaleString()} linear points (possible wires/poles) left unclassified.` : ""}{d.autoSummary.noTerrain ? ` ${d.autoSummary.noTerrain.toLocaleString()} points have no ground beneath them.` : ""}</div>
              <div>Mean confidence {d.autoSummary.meanConf.toFixed(2)} (a rule score, not measured accuracy).</div>
            </div>
          )}
        </div>
      ))}
      {anyAuto && (
        <label className="flex items-center gap-1"><input type="checkbox" checked={s.settings.reviewHighlight} onChange={(e) => updateSettings({ reviewHighlight: e.target.checked })} />Highlight points needing review (magenta)</label>
      )}
    </div>
  );
}
