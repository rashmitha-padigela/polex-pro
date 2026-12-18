// Pole detection + Pole Visualization controls. Detection writes a separate
// pole id per point; every visual control here is display-only.
import { useState } from "react";
import { addManualPole, clearDetectedPoles, poleHistory, redoPoleEdit, undoPoleEdit, cloudToDesign, effectiveOrigin, getPointCloudState, rejectDetectedPole, runPoleDetection, unitToFt, unitToM, updateSettings, usePointCloud } from "@/lib/pointcloud/store";
import { DEFAULT_POLE, type DetectedPole } from "@/lib/pointcloud/pole-detect";
import { resetPoleViz, selectDetectedPole, setPoleViz, usePoleViz } from "@/lib/pointcloud/pole-viz";
import { cameraCommand } from "./CameraRig";

export function PoleVisualizationPanel() {
  const s = usePointCloud(); const pv = usePoleViz(); const v = pv.viz;
  const [p, setP] = useState(DEFAULT_POLE);
  const [radius, setRadius] = useState(0.6);
  const btn = "h-6 px-1.5 rounded border border-border hover:bg-accent disabled:opacity-50";
  const toM = unitToM(s.settings);
  const all = s.datasets.flatMap((d) => (d.poles ?? []).map((pole) => ({ d, pole })));
  const selIdx = pv.sel ? all.findIndex((x) => x.d.id === pv.sel!.datasetId && x.pole.id === pv.sel!.poleId) : -1;
  const cur = selIdx >= 0 ? all[selIdx] : null;

  const focus = (dId: string, pole: DetectedPole) => {
    selectDetectedPole({ datasetId: dId, poleId: pole.id });
    const st = getPointCloudState(); const d = st.datasets.find((x) => x.id === dId); const o = effectiveOrigin(st); if (!d || !o) return;
    const u = unitToFt(st.settings);
    const q = cloudToDesign(o, u, d.origin[0] + pole.cx, d.origin[1] + pole.cy, d.origin[2] + (pole.baseZ + pole.topZ) / 2);
    cameraCommand({ kind: "focusAt", x: q.x, y: q.y, z: q.z, height: (pole.topZ - pole.baseZ) * u });
  };
  const step = (dir: number) => { if (!all.length) return; const n = all[((selIdx < 0 ? (dir > 0 ? -1 : 0) : selIdx) + dir + all.length) % all.length]; focus(n.d.id, n.pole); };
  const tog = (k: "showPoles" | "focus" | "isolate" | "showBoxes" | "showElevationBox" | "showPoleModel" | "showPoleMarker" | "showPoleComponents", label: string) => (
    <label className="flex items-center gap-1"><input type="checkbox" checked={v[k]} onChange={(e) => setPoleViz({ [k]: e.target.checked })} />{label}</label>
  );
  const num = (k: keyof typeof p, label: string, st: number) => (
    <label className="flex items-center gap-1">{label}
      <input type="number" step={st} value={p[k]} onChange={(e) => setP({ ...p, [k]: +e.target.value })} className="h-5 w-14 rounded border border-border bg-background px-1" />
    </label>
  );
  const pickedDs = s.picked ? s.datasets.find((d) => d.name === s.picked!.dataset) : undefined;

  return (
    <div className="rounded border border-border p-2 space-y-2">
      <div className="font-semibold">Pole detection</div>
      <div className="text-muted-foreground">Finds thin, tall, upright and isolated columns of points standing on the ground. Geometric rules, not a trained model: trees with bare trunks, sign posts and building corners can still be picked up, and poles touching trees or with few points may be missed. Check each result. Classification codes and coordinates are not changed.</div>
      <div className="flex flex-wrap gap-2 text-muted-foreground">
        {num("minHeight_m", "Min height m", 0.5)}{num("maxWidth_m", "Max width m", 0.1)}{num("minFill", "Min continuity", 0.05)}{num("minConfidence", "Min confidence", 0.05)}
      </div>
      {s.datasets.map((d) => (
        <div key={d.id} className="space-y-0.5">
          <div className="flex items-center gap-1">
            <span className="truncate flex-1" title={d.name}>{d.name}</span>
            <button className={btn} disabled={!!s.busy} onClick={() => void runPoleDetection(d.id, p)}>{d.poles ? "Re-detect" : "Detect poles"}</button>
            {d.poles && <button className={btn} disabled={!!s.busy} onClick={() => { if (pv.sel?.datasetId === d.id) selectDetectedPole(null); clearDetectedPoles(d.id); }}>Clear</button>}
          </div>
          {d.poleSummary && (
            <div className="text-muted-foreground tabular-nums">
              {d.poles?.length ?? 0} poles · {(d.poleOf ? d.poleOf.reduce((a, x) => a + (x ? 1 : 0), 0) : 0).toLocaleString()} pole points · rejected: {d.poleSummary.rejected.tree} tree-like, {d.poleSummary.rejected.wall} too wide, {d.poleSummary.rejected.short} too short, {d.poleSummary.rejected.gap} gappy
              {d.stride > 1 && <div>Detection uses the {d.count.toLocaleString()} points kept for analysis (1 in {d.stride}).</div>}
            </div>
          )}
        </div>
      ))}
      <div className="flex flex-wrap items-center gap-1">
        <button className={btn} disabled={!pickedDs} title="Click a point at the base or on the missed pole first"
          onClick={() => { if (!pickedDs || !s.picked) return; const np = addManualPole(pickedDs.id, s.picked.x, s.picked.y, radius); if (np) focus(pickedDs.id, np); }}>Add pole at picked point</button>
        <label className="flex items-center gap-1 text-muted-foreground">radius m<input type="number" step={0.1} value={radius} onChange={(e) => setRadius(+e.target.value)} className="h-5 w-12 rounded border border-border bg-background px-1" /></label>
      </div>

      <div className="text-muted-foreground">Right-click a LiDAR point in the 3D view to add a pole there, or near a pole to remove it.</div>
      {(() => { const h = poleHistory(); return (
        <div className="flex items-center gap-1">
          <button className={btn} disabled={!h.canUndo} onClick={undoPoleEdit} title={h.undo}>Undo{h.undo ? ` ${h.undo}` : ""}</button>
          <button className={btn} disabled={!h.canRedo} onClick={redoPoleEdit} title={h.redo}>Redo{h.redo ? ` ${h.redo}` : ""}</button>
        </div>); })()}
      {all.length > 0 && (
        <div className="space-y-1">
          <div className="flex items-center gap-1">
            <button className={btn} onClick={() => step(-1)}>‹ Prev</button>
            <button className={btn} onClick={() => step(1)}>Next ›</button>
            <button className={btn} disabled={!cur} onClick={() => selectDetectedPole(null)}>Deselect</button>
            <span className="text-muted-foreground">{selIdx >= 0 ? `${selIdx + 1} / ${all.length}` : `${all.length} poles`}</span>
          </div>
          {cur && (
            <div className="rounded bg-muted/50 p-1.5 font-mono space-y-0.5">
              <div>Pole P{cur.pole.id} ({cur.pole.source === "manual" ? "added by you" : "detected"}) · {cur.d.name}</div>
              <div>Height {(cur.pole.height_m).toFixed(2)} m · width {cur.pole.width_m != null ? `≈${cur.pole.width_m.toFixed(2)} m` : "not measurable"} · lean {cur.pole.lean_deg.toFixed(1)}°</div>
              <div>{cur.pole.points.toLocaleString()} points · confidence {(cur.pole.confidence * 100).toFixed(0)}%</div>
              <div>Base X {(cur.d.origin[0] + cur.pole.cx).toFixed(3)} Y {(cur.d.origin[1] + cur.pole.cy).toFixed(3)} Z {((cur.d.origin[2] + cur.pole.baseZ) * toM).toFixed(3)} m</div>
              <button className={btn} onClick={() => { rejectDetectedPole(cur.d.id, cur.pole.id); selectDetectedPole(null); }}>Not a pole — remove</button>
            </div>
          )}
          <ul className="max-h-40 overflow-auto">
            {all.map(({ d, pole }, i) => (
              <li key={d.id + pole.id}>
                <button className={`w-full text-left px-1 rounded tabular-nums hover:bg-accent ${i === selIdx ? "bg-accent" : ""}`} onClick={() => focus(d.id, pole)}>
                  P{pole.id} · {pole.source === "manual" ? "Manual" : "Automatic"} · X {(d.origin[0] + pole.cx).toFixed(2)} Y {(d.origin[1] + pole.cy).toFixed(2)} Z {(d.origin[2] + pole.baseZ).toFixed(2)} · elev {((d.origin[2] + pole.baseZ) * toM).toFixed(2)} m · {pole.height_m.toFixed(1)} m tall{i === selIdx ? " · selected" : ""} · box {v.showBoxes ? "on" : "off"}
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="font-semibold pt-1">Pole visualization</div>
      <div className="grid grid-cols-2 gap-1">
        {tog("showPoles", "Show poles")}{tog("showBoxes", "Show pole bounding boxes")}{tog("showElevationBox", "Show Pole Elevation Bounding Box")}{tog("showPoleModel", "Show design pole 3D model")}{tog("showPoleMarker", "Show design pole name marker")}{tog("showPoleComponents", "Show design pole components")}
        {tog("focus", "Pole focus mode")}{tog("isolate", "Isolate poles")}
      </div>
      <label className="flex items-center gap-2">Pole colour<input type="color" value={v.poleColor} onChange={(e) => setPoleViz({ poleColor: e.target.value })} className="h-5 w-8" /></label>
      <label className="flex items-center gap-2">Point size<input type="range" min={1} max={8} step={0.5} value={s.settings.pointSize} onChange={(e) => updateSettings({ pointSize: +e.target.value })} className="flex-1" /><span className="w-8 tabular-nums">{s.settings.pointSize}px</span></label>
      <label className="flex items-center gap-2">Non-pole opacity<input type="range" min={0.05} max={1} step={0.05} value={v.otherOpacity} onChange={(e) => setPoleViz({ otherOpacity: +e.target.value })} className="flex-1" /><span className="w-8 tabular-nums">{Math.round(v.otherOpacity * 100)}%</span></label>
      <label className="flex items-center gap-2">Point density<input type="range" min={0.05} max={1} step={0.05} value={v.density} onChange={(e) => setPoleViz({ density: +e.target.value })} className="flex-1" /><span className="w-8 tabular-nums">{Math.round(v.density * 100)}%</span></label>
      <div className="text-muted-foreground">Density draws a fixed sample of the non-pole points; pole points are always drawn. Nothing is removed from the data.</div>
      <button className={btn} onClick={() => { resetPoleViz(); updateSettings({ pointSize: 2 }); }}>Reset pole view</button>
    </div>
  );
}
