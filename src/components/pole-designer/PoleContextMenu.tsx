// Right-click menu over the 3D view: Add Pole Here / Remove Pole / Cancel.
// Uses the real LiDAR point the 3D layer picked; never screen or camera coordinates.
import { useEffect, useRef } from "react";
import { toast } from "sonner";
import { addManualPole, getPointCloudState, polesNear, rejectDetectedPole, unitToM, usePointCloud } from "@/lib/pointcloud/store";
import { closePoleMenu, noteRightDown, openPoleMenu, POLE_MENU_SETTINGS, usePoleMenu, wasRightDrag } from "@/lib/pointcloud/pole-menu";
import { selectDetectedPole, getPoleSel } from "@/lib/pointcloud/pole-viz";
import { pickPointAtScreen } from "./PointCloudLayer";
import { lidarToDesign } from "@/lib/pointcloud/lidar-place";
import { ESCAPE_PRIORITY, useEscapeHandler } from "@/lib/escape-command";

export interface DesignPoleRef { id: string; label: string; x: number; z: number }
export function PoleContextMenu({ designPoles = [], onAddNew, onEdit, onRemoveDesign }: {
  designPoles?: DesignPoleRef[];
  onAddNew?: (point: { X: number; Y: number; Z: number; dataset: string }) => void;
  onEdit?: (id: string) => void;
  onRemoveDesign?: (id: string) => void;
} = {}) {
  const m = usePoleMenu(); const s = usePointCloud(); const ref = useRef<HTMLDivElement>(null);
  const hasCloud = s.datasets.some((d) => d.visible);

  useEffect(() => {
    const down = (e: PointerEvent) => { if (e.button === 2) noteRightDown(e.clientX, e.clientY); else if (!ref.current?.contains(e.target as Node)) closePoleMenu(); };
    const ctx = (e: MouseEvent) => {
      if (!(e.target instanceof HTMLCanvasElement) || !getPointCloudState().datasets.some((d) => d.visible)) return;
      e.preventDefault();
      if (wasRightDrag(e.clientX, e.clientY)) return;
      const t = performance.now(); const r = e.target.getBoundingClientRect();
      void t;
      // Real LiDAR point nearest the cursor (null → menu explains and disables Add).
      const point = pickPointAtScreen(e.clientX, e.clientY, r);
      openPoleMenu({ sx: e.clientX, sy: e.clientY, bounds: { left: r.left, top: r.top, right: r.right, bottom: r.bottom }, point });
    };
    window.addEventListener("pointerdown", down, true); window.addEventListener("contextmenu", ctx);
    return () => { window.removeEventListener("pointerdown", down, true); window.removeEventListener("contextmenu", ctx); };
  }, []);
  useEscapeHandler(ESCAPE_PRIORITY.INLINE_EDIT, () => {
    if (!m) return false;
    closePoleMenu();
    return true;
  }, Boolean(m));

  if (!m || !hasCloud) return null;
  const toM = unitToM(s.settings); const unit = s.settings.units === "m" ? "m" : s.settings.units === "usft" ? "US ft" : "ft";
  const p = m.point;
  const near = p ? polesNear(p.X, p.Y, POLE_MENU_SETTINGS.removeTolerance_m) : [];
  const sel = getPoleSel();
  if (!p && sel && !near.some((n) => n.datasetId === sel.datasetId && n.pole.id === sel.poleId)) {
    const d = s.datasets.find((x) => x.id === sel.datasetId); const pole = d?.poles?.find((q) => q.id === sel.poleId);
    if (d && pole) near.push({ datasetId: d.id, pole, dist: 0 });
  }
  const dp = p ? lidarToDesign(p) : null;
  const tolFt = POLE_MENU_SETTINGS.removeTolerance_m / 0.3048;
  const nearDesign = dp ? designPoles.map((q) => ({ q, dist: Math.hypot(q.x - dp.x, q.z - dp.z) })).filter((n) => n.dist <= tolFt).sort((a, b) => a.dist - b.dist) : [];
  const W = 240, H = 120 + (near.length + nearDesign.length * 2) * 26;
  const left = Math.max(m.bounds.left + 4, Math.min(m.sx, m.bounds.right - W - 4));
  const top = Math.max(m.bounds.top + 4, Math.min(m.sy, m.bounds.bottom - H - 4));
  const f = (n: number) => n.toFixed(3);

  const add = () => {
    closePoleMenu(); if (!p) return;
    const np = addManualPole(p.datasetId, p.X, p.Y, POLE_MENU_SETTINGS.gatherRadius_m);
    if (!np) { toast.error("Could not add a pole here: the nearby points already belong to another pole."); return; }
    const d = getPointCloudState().datasets.find((x) => x.id === p.datasetId)!;
    selectDetectedPole({ datasetId: d.id, poleId: np.id });
    toast.success(`Pole P${np.id} added`, { description: `Picked point X ${f(p.X)} Y ${f(p.Y)} Z ${f(p.Z)} ${unit} · base Z ${f(d.origin[2] + np.baseZ)} ${unit} · ${d.name}` });
  };
  const remove = (datasetId: string, poleId: number, source: string) => {
    closePoleMenu();
    if (source === "auto" && !window.confirm(`Remove detected pole P${poleId}? LiDAR points and classification stay unchanged. You can undo this.`)) return;
    if (getPoleSel()?.datasetId === datasetId && getPoleSel()?.poleId === poleId) selectDetectedPole(null);
    rejectDetectedPole(datasetId, poleId);
    toast.success(`Pole P${poleId} removed`);
  };
  const item = "w-full text-left px-2 py-1 rounded hover:bg-accent disabled:opacity-40 disabled:hover:bg-transparent";

  return (
    <div ref={ref} role="menu" onContextMenu={(e) => e.preventDefault()} style={{ left, top, width: W }}
      className="fixed z-50 rounded-md border border-border bg-popover text-popover-foreground shadow-lg p-1 text-xs">
      <div className="px-2 py-1 text-muted-foreground font-mono text-[10px] leading-tight">
        {p ? <>X {f(p.X)} Y {f(p.Y)} Z {f(p.Z)} {unit}<br />{s.settings.crs ? s.settings.crs : "File coordinates (CRS not declared)"}</> : "No nearby LiDAR point found. Click closer to the point cloud."}
      </div>
      {onAddNew && <button role="menuitem" className={item + " font-medium"} disabled={!p} onClick={() => { closePoleMenu(); if (p) onAddNew(p); }}>Add New Pole…</button>}
      {nearDesign.map(({ q, dist }) => (
        <div key={q.id}>
          <button role="menuitem" className={item} onClick={() => { closePoleMenu(); onEdit?.(q.id); }}>Edit Pole {q.label}{nearDesign.length > 1 ? ` (${(dist * 0.3048).toFixed(2)} m)` : ""}</button>
          <button role="menuitem" className={item} onClick={() => { closePoleMenu(); if (window.confirm(`Remove pole ${q.label} from the design? LiDAR points are not changed.`)) onRemoveDesign?.(q.id); }}>Remove Pole {q.label}</button>
        </div>
      ))}
      <button role="menuitem" className={item} disabled={!p} onClick={add}>Mark LiDAR pole here</button>
      {near.length === 0 && nearDesign.length === 0 && <button role="menuitem" className={item} disabled>Remove Pole</button>}
      {near.map((n) => (
        <button key={n.datasetId + n.pole.id} role="menuitem" className={item} onClick={() => remove(n.datasetId, n.pole.id, n.pole.source)}>
          Remove LiDAR pole P{n.pole.id}{near.length > 1 ? ` (${(n.dist * toM).toFixed(2)} m)` : ""}{n.pole.source === "manual" ? " · manual" : ""}
        </button>
      ))}
      <button role="menuitem" className={item} onClick={closePoleMenu}>Cancel</button>
    </div>
  );
}
