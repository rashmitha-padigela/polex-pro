import { useEffect, useState } from "react";
import { Download, RefreshCw, Globe } from "lucide-react";
import { Button } from "@/components/ui/button";
import { resolveCloudCrs } from "@/lib/pointcloud/alignment";
import { usePointCloud, updateSettings, recalculateTerrain, unitToM } from "@/lib/pointcloud/store";

export function TerrainControls({ projectCrs, onCoordinateSystem }: { projectCrs: string; onCoordinateSystem: () => void }) {
  const state = usePointCloud(); const s = state.settings; const t = state.terrain;
  const [maxEdgeDraft, setMaxEdgeDraft] = useState(s.tinMaxEdge == null ? "" : String(s.tinMaxEdge));
  const [contourDraft, setContourDraft] = useState(String(s.contourInterval));
  useEffect(() => { setMaxEdgeDraft(s.tinMaxEdge == null ? "" : String(s.tinMaxEdge)); }, [s.tinMaxEdge]);
  useEffect(() => { setContourDraft(String(s.contourInterval)); }, [s.contourInterval]);
  const resolved = resolveCloudCrs(state.datasets, s.crs);
  const sourceCrsLabel = resolved.parsed.name && resolved.parsed.epsg
    ? `${resolved.parsed.name} (${resolved.parsed.epsg})`
    : resolved.parsed.name || resolved.parsed.epsg || (resolved.text ? resolved.text.slice(0, 60) : null) || "Unknown · manual alignment";
  const verticalDatumLabel = resolved.parsed.verticalDatum || s.verticalDatum || "Not declared · review required";
  const downloadTin = () => {
    if (!t?.tin) return;
    const lines = ["0", "SECTION", "2", "ENTITIES"];
    for (let k = 0; k < t.tin.triangles.length; k += 3) {
      lines.push("0", "3DFACE", "8", "TERRAIN");
      for (let corner = 0; corner < 4; corner++) {
        const id = t.tin.triangles[k + Math.min(corner, 2)];
        if (id == null) continue;
        for (let axis = 0; axis < 3; axis++) lines.push(String(10 + corner + axis * 10), String(t.tin.xyz[id * 3 + axis]));
      }
    }
    lines.push("0", "ENDSEC", "0", "EOF");
    const url = URL.createObjectURL(new Blob([lines.join("\n")], { type: "application/dxf" }));
    const a = document.createElement("a"); a.href = url; a.download = "terrain-source-coordinates.dxf"; a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  return <section className="space-y-2 border-y border-border py-3" aria-label="Terrain surface properties">
    <div className="flex items-center justify-between gap-2"><h3 className="font-semibold">TIN &amp; Terrain</h3><Button size="sm" variant="outline" disabled={!state.datasets.length || !!state.busy} onClick={() => void recalculateTerrain()}><RefreshCw className="size-3" />Rebuild TIN</Button></div>
    <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-muted-foreground">
      <dt>Project CRS</dt><dd className="break-words">{projectCrs || "Not specified"}</dd>
      <dt>Source CRS</dt><dd className="break-words">{sourceCrsLabel}</dd>
      <dt>Vertical datum</dt><dd>{verticalDatumLabel}</dd>
      <dt>Triangles</dt><dd>{t?.tin ? (t.tin.triangles.length / 3).toLocaleString() : "—"}</dd>
      <dt>Surface area</dt><dd>{t?.tin ? `${(t.tin.area * unitToM(s) ** 2).toFixed(1)} m²` : "—"}</dd>
      <dt>Rejected triangles</dt><dd>{t?.tin?.rejected ?? "—"}</dd>
    </dl>
    <div className="flex flex-wrap gap-x-3 gap-y-2">
      <label className="flex items-center gap-1"><input type="checkbox" checked={s.groundMeshVisible} onChange={e => updateSettings({ groundMeshVisible: e.target.checked, ...(e.target.checked ? { groundOn: true } : {}) })} />Terrain surface</label>
      <label className="flex items-center gap-1"><input type="checkbox" checked={s.tinEdgesVisible} onChange={e => updateSettings({ tinEdgesVisible: e.target.checked, ...(e.target.checked ? { groundOn: true } : {}) })} />TIN edges</label>
      <label className="flex items-center gap-1"><input type="checkbox" checked={s.contoursVisible} onChange={e => updateSettings({ contoursVisible: e.target.checked, ...(e.target.checked ? { groundOn: true } : {}) })} />Contours</label>
    </div>
    <div className="grid grid-cols-2 gap-2">
      <label className="space-y-1">Max edge ({s.units})<input aria-label="Maximum TIN edge" type="number" min="0.01" step="any" placeholder="Auto · 3× grid" value={maxEdgeDraft} onChange={e => { const raw = e.target.value; setMaxEdgeDraft(raw); const v = Number(raw); if (!raw.trim()) updateSettings({ tinMaxEdge: null }); else if (Number.isFinite(v) && v > 0) updateSettings({ tinMaxEdge: v }); }} onBlur={() => setMaxEdgeDraft(s.tinMaxEdge == null ? "" : String(s.tinMaxEdge))} className="h-7 w-full rounded border border-border bg-background px-2" /></label>
      <label className="space-y-1">Contour interval ({s.units})<input aria-label="Contour interval" type="number" min="0.01" step="any" value={contourDraft} onChange={e => { const raw = e.target.value; setContourDraft(raw); const v = Number(raw); if (raw.trim() && Number.isFinite(v) && v > 0) updateSettings({ contourInterval: v }); }} onBlur={() => setContourDraft(String(s.contourInterval))} className="h-7 w-full rounded border border-border bg-background px-2" /></label>
    </div>
    <div className="flex flex-wrap gap-2"><Button size="sm" variant="outline" onClick={onCoordinateSystem}><Globe className="size-3" />Coordinate System</Button><Button size="sm" variant="outline" disabled={!t?.tin?.triangles.length} onClick={downloadTin}><Download className="size-3" />TIN DXF</Button></div>
    {state.datasets.some(d => d.meta?.source.includes("DEM")) && <p className="text-warning-foreground">Web DEM — Preliminary. Verify with survey before final design.</p>}
  </section>;
}