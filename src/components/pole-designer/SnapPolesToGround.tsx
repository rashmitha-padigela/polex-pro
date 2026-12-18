// One-click "Snap Poles to Ground" with preview, auto mode and undo.
import { useEffect, useMemo, useRef, useState } from "react";
import { cn } from "@/lib/utils";
import type { PoleState } from "@/components/pole-designer/types";
import { effectiveOrigin, updateSettings, usePointCloud } from "@/lib/pointcloud/store";
import { anchorPole, resolveCloudCrs } from "@/lib/pointcloud/alignment";
import { geoDesignToCloud } from "@/lib/pointcloud/geo";
import { cloudVerticalRef } from "@/lib/pointcloud/vertical";
import { anchorSurfaceZ, applyGroundSnap, planGroundSnap, undoGroundSnap, type ElevationSnapshot } from "@/lib/pointcloud/snap";

// Kept outside React so Undo survives closing the panel.
let lastSnapshot: ElevationSnapshot | null = null;
const pick = (p: PoleState) => ({ groundElevation_ft: p.groundElevation_ft, elevationSource: p.elevationSource, elevationDatum: p.elevationDatum, elevationUpdatedAt: p.elevationUpdatedAt });
const f = (v: number | null, d = 2) => (v == null ? "—" : v.toFixed(d));

export function SnapPolesToGround({ poles, selectedPoleIds, onSetPoles }: {
  poles: PoleState[]; selectedPoleIds?: string[]; onSetPoles: (fn: (prev: PoleState[]) => PoleState[]) => void;
}) {
  const s = usePointCloud();
  const [preview, setPreview] = useState(false);
  const [scope, setScope] = useState<"all" | "selected">("all");
  const [incWarn, setIncWarn] = useState(true);
  const [auto, setAuto] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [canUndo, setCanUndo] = useState(!!lastSnapshot);
  const frame = effectiveOrigin(s);
  const declared = resolveCloudCrs(s.datasets, s.settings.crs).parsed.verticalDatum;
  const vref = cloudVerticalRef(declared, s.settings.verticalDatum);
  const datum = `Point cloud ground (${vref.ref === "unknown" ? "vertical datum not declared" : vref.label})`;
  const rows = useMemo(() => planGroundSnap(poles, s.terrain, frame, s.settings, datum, s.datasets),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [poles, s.terrain, s.datasets, frame?.x, frame?.y, frame?.z, frame?.rot, s.settings.geo, s.settings.units, datum]);
  const sel = selectedPoleIds?.length ? new Set(selectedPoleIds) : null;
  const only = scope === "selected" && sel ? sel : undefined;
  const shown = only ? rows.filter((r) => only.has(r.poleId)) : rows;
  const applicableCount = shown.filter((r) => r.ground_ft != null && (r.status === "READY" || (incWarn && r.status === "WARNING"))).length;
  const canSnap = Boolean(s.terrain || s.datasets.length > 0);

  const apply = (quiet = false) => {
    const r = applyGroundSnap(poles, rows, datum, incWarn, only);
    const changed = new Map(r.poles.filter((p, i) => p !== poles[i]).map((p) => [p.id, p]));
    onSetPoles((prev) => prev.map((p) => changed.get(p.id) ? { ...p, ...pick(changed.get(p.id)!) } : p));
    // Ensure scene vertical reference isn't stuck at a stale 0 when real cloud elevation exists.
    if (s.settings.geo && s.settings.origin && s.settings.origin.z === 0) {
      const anchor = anchorPole(poles);
      if (anchor) {
        const at = geoDesignToCloud(s.settings.geo, s.settings.geo.anchorLayout.x, s.settings.geo.anchorLayout.z);
        const refZ = anchorSurfaceZ(s.terrain, s.datasets, at.X, at.Y, s.settings);
        if (refZ && Math.abs(refZ.z) > 1e-3) updateSettings({ origin: { x: s.settings.origin.x, y: s.settings.origin.y, z: refZ.z } });
      }
    }
    if (Object.keys(r.snapshot).length) { lastSnapshot = r.snapshot; setCanUndo(true); }
    if (!quiet || r.summary.aligned) setMsg(`${r.summary.aligned} pole(s) aligned · ${r.summary.skipped} skipped · ${r.summary.review} need review.`);
    setPreview(false);
  };

  // Auto mode: re-apply when the ground surface or placement changes. Values are absolute, so this never accumulates.
  const autoKey = useRef("");
  useEffect(() => {
    if (!auto) return;
    const key = rows.map((r) => `${r.poleId}:${r.ground_ft}:${r.status}`).join("|");
    if (key === autoKey.current) return;
    autoKey.current = key;
    const needs = rows.some((r) => {
      if (r.ground_ft == null || !(r.status === "READY" || (incWarn && r.status === "WARNING"))) return false;
      const p = poles.find((q) => q.id === r.poleId);
      return p?.elevationSource !== "pointcloud" || p?.groundElevation_ft !== r.ground_ft;
    });
    if (needs) apply(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [auto, rows, incWarn]);

  const undo = () => {
    const snap = lastSnapshot; if (!snap) return;
    onSetPoles((prev) => undoGroundSnap(prev, snap));
    lastSnapshot = null; setCanUndo(false); setAuto(false);
    setMsg(`Restored ${Object.keys(snap).length} pole elevation(s).`);
  };

  return (
    <div className="rounded border border-border p-2 space-y-1.5">
      <div className="font-semibold">Snap Poles to Ground</div>
      <div className="text-muted-foreground">Moves each pole vertically so its base sits on the cloud ground at its exact position. Horizontal position, height, embedment, attachments and span connections are kept; wire attachment heights follow the pole and sag/clearances are recalculated.</div>
      <div className="flex flex-wrap gap-2 items-center">
        <select value={scope} onChange={(e) => setScope(e.target.value as "all" | "selected")} className="h-6 rounded border border-border bg-background">
          <option value="all">All poles</option><option value="selected" disabled={!sel}>Selected poles{sel ? ` (${sel.size})` : ""}</option>
        </select>
        <label className="flex items-center gap-1"><input type="checkbox" checked={incWarn} onChange={(e) => setIncWarn(e.target.checked)} />Include WARNING poles</label>
        <label className="flex items-center gap-1"><input type="checkbox" checked={auto} onChange={(e) => setAuto(e.target.checked)} />Automatic</label>
      </div>
      <div className="flex gap-1.5">
        <button onClick={() => { setPreview(true); setMsg(null); }} disabled={!canSnap} className="h-6 px-2 rounded bg-primary text-primary-foreground disabled:opacity-50">Snap Poles to Ground</button>
        <button onClick={undo} disabled={!canUndo} className="h-6 px-2 rounded border border-border disabled:opacity-40">Undo Last Alignment</button>
      </div>
      {!canSnap && <div className="text-muted-foreground">Load a point cloud with ground points first.</div>}
      {vref.ref === "unknown" && s.terrain && <div className="text-warning-foreground">Cloud vertical datum not declared — elevations are stored as “point cloud ground” without a named datum.</div>}
      {msg && <div className="text-muted-foreground">{msg}</div>}
      {preview && (
        <div className="space-y-1">
          <table className="w-full font-mono">
            <thead className="text-muted-foreground"><tr><th className="text-left">Pole</th><th>Original ft</th><th>Ground ft</th><th>ΔZ ft</th><th>Corrected ft</th><th>Spread</th><th>Status</th></tr></thead>
            <tbody>{shown.map((r) => (
              <tr key={r.poleId} title={r.notes.join(" ")}>
                <td>{r.label}</td><td className="text-right">{f(r.original_ft)}</td><td className="text-right">{f(r.ground_ft)}</td>
                <td className="text-right">{r.delta_ft != null ? f(r.delta_ft) : r.original_ft != null && r.ground_ft != null ? "replace" : "—"}</td>
                <td className="text-right">{r.status === "SKIPPED" ? "unchanged" : f(r.ground_ft)}</td>
                <td className="text-right">{r.spread_ft != null ? `±${f(r.spread_ft)}` : r.interpolated ? "interp." : "—"}</td>
                <td className={cn("text-center font-semibold", r.status === "READY" ? "text-success" : r.status === "WARNING" ? "text-warning-foreground" : "text-destructive")}>{r.status}</td>
              </tr>
            ))}</tbody>
          </table>
          {shown.filter((r) => r.notes.length).map((r) => <div key={r.poleId} className="text-muted-foreground">{r.label}: {r.notes.join(" ")}</div>)}
          <div className="flex gap-1.5">
            <button onClick={() => apply()} disabled={applicableCount === 0} className="h-6 px-2 rounded bg-primary text-primary-foreground disabled:opacity-50">Apply Ground Alignment ({applicableCount})</button>
            <button onClick={() => setPreview(false)} className="h-6 px-2 rounded border border-border">Cancel</button>
          </div>
        </div>
      )}
    </div>
  );
}
