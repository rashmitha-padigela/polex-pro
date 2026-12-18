// Point Cloud Manager + Ground Elevation + clearance results panel.

import { useEffect, useMemo, useRef, useState } from "react";
import { Globe, MapPin, Download, Eye, EyeOff, RefreshCw, Trash2, Upload, Replace } from "lucide-react";
import { cn } from "@/lib/utils";
import type { PoleState, Span } from "@/components/pole-designer/types";
import type { ClearanceSurface } from "@/components/pole-designer/nesc";
import type { DatasetKind } from "@/lib/pointcloud/types";
import {
  addPointCloudFile, effectiveOrigin, unitToM, designToCloud, unitToFt, recalculateTerrain, removeDataset, toggleDataset, updateSettings, usePointCloud,
} from "@/lib/pointcloud/store";
import { analyzeSpans, clearanceCsv } from "@/lib/pointcloud/clearance";
import { groundAt } from "@/lib/pointcloud/terrain";
import { anchorSurfaceZ } from "@/lib/pointcloud/snap";
import type { ColumnMap } from "@/lib/pointcloud/xyz";
import { alignmentReport, anchorPole, buildGeoFrame, resolveCloudCrs } from "@/lib/pointcloud/alignment";
import { geoDesignToCloud, latLngFromEnu } from "@/lib/pointcloud/geo";
import { enuFromLatLng } from "@/lib/coordinates";
import { InternetPointCloudDialog } from "./InternetPointCloudDialog";
import { StoredLidarFiles } from "./StoredLidarFiles";
import { VerticalDatumCheck } from "./VerticalDatumCheck";
import { SnapPolesToGround } from "./SnapPolesToGround";
import { ClassificationPanel } from "./ClassificationPanel";
import { TerrainControls } from "./TerrainControls";
import { WebTerrainControl } from "./WebTerrainControl";

export function usePointCloudAnalysis(poles: PoleState[], spans: Span[], surface: ClearanceSurface, enabled = true) {
  const s = usePointCloud();
  const analysisSettings = useMemo(() => s.settings,
    [s.settings.units, s.settings.crs, s.settings.verticalDatum, s.settings.geo, s.settings.origin, s.settings.rotation_deg, s.settings.corridor, s.settings.warnMargin_ft, s.settings.minClearance_ft]);
  const [result, setResult] = useState<ReturnType<typeof analyzeSpans> | null>(null);
  useEffect(() => {
    const o = effectiveOrigin(s);
    setResult(null);
    if (!enabled || !o || !s.datasets.length || !s.terrain) return;
    const worker = new Worker(new URL("../../lib/pointcloud/clearance.worker.ts", import.meta.url), { type: "module" });
    worker.onmessage = (e: MessageEvent<{ result?: ReturnType<typeof analyzeSpans>; error?: string }>) => {
      if (e.data.error) console.error("Terrain clearance worker error:", e.data.error);
      setResult(e.data.result ?? null);
    };
    worker.onerror = () => setResult(null);
    worker.postMessage([poles, spans, s.terrain, s.datasets.map(({ file, ...d }) => d), analysisSettings, o, surface]);
    return () => worker.terminate();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [poles, spans, s.terrain, s.datasets, analysisSettings, surface, enabled]);
  return result;
}

const fmt = (v: number | null | undefined, d = 2) => (v == null || !Number.isFinite(v) ? "—" : v.toFixed(d));
const STATUS_CLS = {
  pass: "bg-success/15 text-success", warn: "bg-warning/20 text-warning-foreground", fail: "bg-destructive/15 text-destructive", needs_review: "bg-muted text-muted-foreground",
} as const;
const SURFACES: { id: ClearanceSurface; label: string }[] = [
  { id: "road_truck", label: "Road / truck traffic" }, { id: "residential_drive", label: "Residential drive" },
  { id: "pedestrian", label: "Pedestrian only" }, { id: "fields", label: "Fields" }, { id: "railroad", label: "Railroad" },
  { id: "water_no_sail", label: "Water (no sail)" }, { id: "oversize_vehicle", label: "Oversize vehicle" },
];

export function PointCloudPanel({ poles, spans, surface, onSurface, onApplyElevations, onSetPoles, selectedPoleIds, projectCrs = "", onCoordinateSystem = () => {}, analysis }: {
  analysis?: ReturnType<typeof analyzeSpans> | null;
  projectCrs?: string; onCoordinateSystem?: () => void;
  onSetPoles?: (fn: (prev: PoleState[]) => PoleState[]) => void; selectedPoleIds?: string[];
  poles: PoleState[]; spans: Span[]; surface: ClearanceSurface; onSurface: (s: ClearanceSurface) => void;
  onApplyElevations?: (m: Record<string, { ft: number; datum: string }>) => void;
}) {
  const s = usePointCloud();
  const ownAnalysis = usePointCloudAnalysis(poles, spans, surface, analysis === undefined);
  const res = analysis === undefined ? ownAnalysis : analysis;
  const fileRef = useRef<HTMLInputElement>(null);
  const [kind, setKind] = useState<DatasetKind>("mixed");
  const [cols, setCols] = useState<string>("");
  const [replaceId, setReplaceId] = useState<string | null>(null);
  const toM = unitToM(s.settings);
  const [alignErr, setAlignErr] = useState<string | null>(null);
  const declaredCrs = s.datasets.find((d) => d.crs && !d.crs.startsWith("GeoTIFF"))?.crs ?? null;
  /** Exact CRS match: reproject cloud ↔ design through WGS84 (no visual shifting). */
  const matchCoords = () => {
    setAlignErr(null);
    try {
      const { frame, units } = buildGeoFrame(poles, s.datasets, s.settings.crs);
      const at = geoDesignToCloud(frame, frame.anchorLayout.x, frame.anchorLayout.z);
      const refZ = anchorSurfaceZ(s.terrain, s.datasets, at.X, at.Y, { units, geo: frame });
      updateSettings({
        geo: frame, manualAlign: false, units, origin: { x: at.X, y: at.Y, z: refZ?.z ?? 0 }, rotation_deg: 0,
        alignNote: refZ?.fromAnchor
          ? "Design ground level set to the cloud ground under the anchor pole."
          : "No cloud ground under the anchor pole — design ground level set to the lowest ground point.",
      });
    } catch (e) { setAlignErr((e as Error).message); }
  };
  const report = useMemo(() => alignmentReport(poles, s.datasets, s.settings), [poles, s.datasets, s.settings]);
  const autoTried = useRef<string>("");
  useEffect(() => {
    const key = s.datasets.map((d) => d.id).join("|") + s.settings.crs + (s.terrain ? "t" : "");
    if (s.settings.geo || s.settings.manualAlign || !s.datasets.length || autoTried.current === key) return;
    if (!resolveCloudCrs(s.datasets, s.settings.crs).text || !anchorPole(poles)) return;
    autoTried.current = key;
    matchCoords();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [s.datasets, s.terrain, s.settings.crs, s.settings.geo, s.settings.manualAlign]);
  const [showNet, setShowNet] = useState(false);
  const [gcp, setGcp] = useState({ lat: "", lng: "", z: "" });
  const o = effectiveOrigin(s);
  const set = s.settings;

  const colMap = (): ColumnMap | undefined => {
    const p = cols.split(/[,\s]+/).filter(Boolean).map((x) => Number(x) - 1);
    if (p.length < 3 || p.some((x) => !Number.isInteger(x) || x < 0)) return undefined;
    return { x: p[0], y: p[1], z: p[2], cls: p[3] ?? null };
  };
  const onFiles = async (files: FileList | null) => {
    if (!files) return;
    for (const f of Array.from(files)) await addPointCloudFile(f, kind, colMap(), replaceId ?? undefined);
    setReplaceId(null);
    if (fileRef.current) fileRef.current.value = "";
  };
  const downloadCsv = () => {
    if (!res) return;
    const blob = new Blob([clearanceCsv(res, set)], { type: "text/csv" });
    const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = "point-cloud-clearances.csv"; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };
  const hoverGround = s.hover && s.terrain ? groundAt(s.terrain, s.hover.x, s.hover.y) : null;

  return (
    <div className="space-y-3 text-[11px]">
      {/* Add */}
      <div className="space-y-1.5">
        <button onClick={() => setShowNet(true)} className="h-7 w-full rounded border border-primary text-primary inline-flex items-center justify-center gap-1 hover:bg-primary/10"><Globe className="w-3 h-3" /> Download Point Cloud from Internet</button>
        {showNet && <InternetPointCloudDialog poles={poles} onClose={() => setShowNet(false)} onLoaded={() => { autoTried.current = ""; }} />}
        <div className="flex gap-1.5 items-center">
          <select value={kind} onChange={(e) => setKind(e.target.value as DatasetKind)} className="h-7 rounded border border-border bg-background px-1 flex-1">
            <option value="mixed">Mixed (use file classes)</option>
            <option value="ground">Ground points</option>
            <option value="pole">Pole points</option>
            <option value="cable">Cable points</option>
          </select>
          <button onClick={() => fileRef.current?.click()} disabled={!!s.busy} className="h-7 px-2 rounded bg-primary text-primary-foreground inline-flex items-center gap-1 disabled:opacity-50">
            <Upload className="w-3 h-3" /> {replaceId ? "Choose replacement" : "Add point cloud"}
          </button>
        </div>
        <input value={cols} onChange={(e) => setCols(e.target.value)} placeholder="Text files: X,Y,Z[,class] column numbers, e.g. 1,2,3,4 (blank = auto)" className="h-7 w-full rounded border border-border bg-background px-2" />
        <input ref={fileRef} type="file" multiple accept=".las,.laz,.xyz,.txt,.csv,.pts" className="hidden" onChange={(e) => onFiles(e.target.files)} />
        {s.busy && (
          <div><div className="text-muted-foreground">{s.busy.label}… {Math.round(s.busy.progress * 100)}%</div>
            <div className="h-1 rounded bg-muted overflow-hidden"><div className="h-full bg-primary" style={{ width: `${s.busy.progress * 100}%` }} /></div></div>
        )}
        {s.error && <div className="rounded border border-destructive/40 bg-destructive/10 p-1.5 text-destructive">{s.error}</div>}
      </div>
      <StoredLidarFiles />
      <WebTerrainControl poles={poles} spans={spans} />
      <TerrainControls projectCrs={projectCrs} onCoordinateSystem={onCoordinateSystem} />

      {/* Datasets */}
      {s.datasets.length > 0 && (
        <ul className="space-y-1">
          {s.datasets.map((d) => (
            <li key={d.id} className="rounded border border-border p-1.5">
              <div className="flex items-center gap-1">
                <span className="font-medium truncate flex-1" title={d.name}>{d.name}</span>
                <button title={d.visible ? "Hide" : "Show"} onClick={() => toggleDataset(d.id)}>{d.visible ? <Eye className="w-3 h-3" /> : <EyeOff className="w-3 h-3" />}</button>
                <button title="Replace" onClick={() => { setReplaceId(d.id); setKind(d.kind); fileRef.current?.click(); }}><Replace className="w-3 h-3" /></button>
                <button title="Remove from viewer (your file is not deleted)" className="text-destructive" onClick={() => removeDataset(d.id)}><Trash2 className="w-3 h-3" /></button>
              </div>
              <div className="text-muted-foreground">
                {d.format.toUpperCase()} · {d.kind} · {d.count.toLocaleString()} pts{d.stride > 1 ? ` of ${d.sourceCount.toLocaleString()}` : ""} · Z {fmt(d.bounds.minZ * toM)}–{fmt(d.bounds.maxZ * toM)} m
              </div>
              <div className="text-muted-foreground">Classes: {d.classificationSource === "file" ? "from file" : d.classificationSource === "dataset-type" ? "from dataset type" : "auto-detected (uncertain)"} · CRS: {d.crs ? <span title={d.crs}>declared in file</span> : "not declared"}</div>
              {d.meta && <div className="text-muted-foreground">Source: {d.meta.source} · {d.meta.acquired ?? "date unknown"} · {d.meta.license}{d.meta.metaUrl && <> · <a className="underline" href={d.meta.metaUrl} target="_blank" rel="noreferrer">metadata</a></>}</div>}
              {d.file && <button className="underline text-muted-foreground" onClick={() => { const a = document.createElement("a"); a.href = URL.createObjectURL(d.file!); a.download = d.name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000); }}>Save original file</button>}
              {d.warnings.map((w, i) => <div key={i} className="text-warning-foreground">⚠ {w}</div>)}
            </li>
          ))}
        </ul>
      )}

      {/* Ground elevation */}
      <div className="rounded border border-border p-2 space-y-1.5">
        <div className="flex items-center justify-between">
          <span className="font-semibold">Ground Elevation</span>
          <button role="switch" aria-checked={set.groundOn} onClick={() => updateSettings({ groundOn: !set.groundOn })}
            className={cn("px-2 py-0.5 rounded font-semibold", set.groundOn ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground")}>{set.groundOn ? "ON" : "OFF"}</button>
        </div>
        {s.terrain ? (
          <div className="text-muted-foreground">
            {s.terrain.groundPoints.toLocaleString()} ground pts · grid {fmt(s.terrain.cell * toM)} m · coverage {(s.terrain.coverage * 100).toFixed(0)}% · Z {fmt(s.terrain.zMin * toM)}–{fmt(s.terrain.zMax * toM)} m
            {s.terrain.meanStd != null && <> · cell spread ±{fmt(s.terrain.meanStd * toM, 3)} m</>}
          </div>
        ) : <div className="text-muted-foreground">{s.terrainNote ?? "Load a point cloud with ground points to build the surface."}</div>}
        {s.terrain?.warnings.map((w, i) => <div key={i} className="text-warning-foreground">⚠ {w}</div>)}
        {s.terrain && s.terrainNote && <div className="text-warning-foreground">⚠ {s.terrainNote}</div>}
        <div className="grid grid-cols-2 gap-1.5">
          <label className="flex items-center gap-1">Opacity<input type="range" min={0.1} max={1} step={0.05} value={set.groundOpacity} onChange={(e) => updateSettings({ groundOpacity: Number(e.target.value) })} className="flex-1" /></label>
          <select value={set.ramp} onChange={(e) => updateSettings({ ramp: e.target.value as typeof set.ramp })} className="h-6 rounded border border-border bg-background">
            <option value="terrain">Terrain colours</option><option value="grey">Greyscale</option><option value="viridis">Viridis</option>
          </select>
          <label className="flex items-center gap-1">Cloud units
            <select value={set.units} onChange={(e) => updateSettings({ units: e.target.value as "m" | "ft" | "usft" })} className="h-6 rounded border border-border bg-background flex-1"><option value="m">metres</option><option value="ft">feet</option><option value="usft">US survey feet</option></select></label>
          <label className="flex items-center gap-1">Grid
            <input type="number" min={0} step={0.25} placeholder="auto" value={set.cellSize ?? ""} onChange={(e) => updateSettings({ cellSize: e.target.value === "" ? null : Number(e.target.value) })} className="h-6 w-full rounded border border-border bg-background px-1" /></label>
          <input value={set.verticalDatum} onChange={(e) => updateSettings({ verticalDatum: e.target.value })} placeholder="Vertical datum (NAVD88 or NAD83 ellipsoid)" className="h-6 rounded border border-border bg-background px-1" />
        </div>
        <button onClick={() => recalculateTerrain()} disabled={!s.datasets.length || !!s.busy} className="h-6 px-2 rounded border border-border inline-flex items-center gap-1 hover:bg-accent disabled:opacity-40"><RefreshCw className="w-3 h-3" /> Recalculate</button>

        {s.hover && <div className="font-mono">Cursor X {fmt(s.hover.x, 3)} Y {fmt(s.hover.y, 3)} · ground {hoverGround ? `${fmt(hoverGround.z * toM, 3)} m` : "no data"}</div>}
        {s.picked && <div className="font-mono">Picked {s.picked.category} ({s.picked.dataset}): X {fmt(s.picked.x, 3)} Y {fmt(s.picked.y, 3)} Z {fmt(s.picked.z * toM, 3)} m</div>}
      </div>

      <ClassificationPanel />

      {onSetPoles && s.datasets.length > 0 && <SnapPolesToGround poles={poles} selectedPoleIds={selectedPoleIds} onSetPoles={onSetPoles} />}

      {/* Alignment */}
      {o && (
        <div className="rounded border border-border p-2 space-y-1.5">
          <div className="flex items-center justify-between">
            <span className="font-semibold">Coordinate matching</span>
            <span className={cn("px-1.5 rounded font-semibold", report.status === "ALIGNED" ? "bg-success/15 text-success" : report.status === "WARNING" ? "bg-warning/20 text-warning-foreground" : report.status === "FAILED" ? "bg-destructive/15 text-destructive" : "bg-muted text-muted-foreground")}>{report.status}</span>
          </div>
          <div className="flex gap-1.5">
            <input value={set.crs} onChange={(e) => updateSettings({ crs: e.target.value })} placeholder={declaredCrs ? "Using CRS declared in file" : "Cloud CRS, e.g. EPSG:2229 or WKT"} className="h-6 flex-1 rounded border border-border bg-background px-1" />
            <button onClick={matchCoords} className="h-6 px-2 rounded bg-primary text-primary-foreground inline-flex items-center gap-1"><MapPin className="w-3 h-3" /> Match coordinates</button>
          </div>
          {alignErr && <div className="text-destructive">{alignErr}</div>}
          {report.messages.map((m, i) => <div key={i} className={report.status === "ALIGNED" ? "text-muted-foreground" : "text-warning-foreground"}>{m}</div>)}
          <dl className="grid grid-cols-[auto_1fr] gap-x-2 text-muted-foreground">
            <dt>Source CRS</dt><dd>{report.sourceCrs ?? "unknown"}{report.sourceEpsg ? ` (${report.sourceEpsg})` : ""}{report.crsFrom ? ` · from ${report.crsFrom === "file" ? "file" : "your entry"}` : ""}</dd>
            <dt>Target</dt><dd>{report.target}</dd>
            <dt>Method</dt><dd>{report.method}</dd>
            <dt>Units</dt><dd>horizontal {report.horizontalUnits ?? "—"} · vertical {report.verticalUnits ?? "—"}</dd>
            <dt>Vertical datum</dt><dd>{report.verticalDatum ?? "not declared"}</dd>
            {report.originalBbox && <><dt>Original box</dt><dd className="font-mono">{fmt(report.originalBbox.minX, 1)}, {fmt(report.originalBbox.minY, 1)} → {fmt(report.originalBbox.maxX, 1)}, {fmt(report.originalBbox.maxY, 1)} · Z {fmt(report.originalBbox.minZ, 1)}–{fmt(report.originalBbox.maxZ, 1)}</dd></>}
            {report.latLngBbox && <><dt>Lat/Lng box</dt><dd className="font-mono">{report.latLngBbox.south.toFixed(6)}, {report.latLngBbox.west.toFixed(6)} → {report.latLngBbox.north.toFixed(6)}, {report.latLngBbox.east.toFixed(6)}</dd></>}
            {report.designBbox && <><dt>Design box</dt><dd className="font-mono">X {fmt(report.designBbox.minX, 1)}…{fmt(report.designBbox.maxX, 1)} ft · Z {fmt(report.designBbox.minZ, 1)}…{fmt(report.designBbox.maxZ, 1)} ft</dd></>}
            <dt>Accuracy</dt><dd>{report.uncertainty}</dd>
          </dl>
          {set.alignNote && <div className="text-muted-foreground">{set.alignNote}</div>}
          {set.geo && (
            <div className="space-y-1">
              <div className="font-medium">Check against a control point</div>
              <div className="flex gap-1">
                <input placeholder="Lat" value={gcp.lat} onChange={(e) => setGcp({ ...gcp, lat: e.target.value })} className="h-6 w-24 rounded border border-border bg-background px-1" />
                <input placeholder="Lng" value={gcp.lng} onChange={(e) => setGcp({ ...gcp, lng: e.target.value })} className="h-6 w-24 rounded border border-border bg-background px-1" />
                <input placeholder={`Ground elev (${set.units})`} value={gcp.z} onChange={(e) => setGcp({ ...gcp, z: e.target.value })} className="h-6 flex-1 rounded border border-border bg-background px-1" />
              </div>
              {(() => {
                const la = Number(gcp.lat), ln = Number(gcp.lng), zz = Number(gcp.z);
                if (!gcp.lat || !gcp.lng || !Number.isFinite(la) || !Number.isFinite(ln) || !s.terrain) return null;
                const e = enuFromLatLng(la, ln, set.geo.ref);
                const c = geoDesignToCloud(set.geo, set.geo.anchorLayout.x + e.east_ft, set.geo.anchorLayout.z - e.north_ft);
                const g = groundAt(s.terrain, c.X, c.Y);
                return <div className="font-mono text-muted-foreground">Cloud ground {g ? fmt(g.z, 3) : "no data"} {set.units}{g && gcp.z !== "" && Number.isFinite(zz) ? ` · difference ${fmt(g.z - zz, 3)} ${set.units}` : ""}</div>;
              })()}
            </div>
          )}
          {set.geo && <VerticalDatumCheck poles={poles} onApply={onApplyElevations} />}
          {set.geo ? (
            <button onClick={() => updateSettings({ geo: null, manualAlign: true, origin: null, alignNote: null })} className="underline text-muted-foreground">Clear coordinate match (use manual placement)</button>
          ) : (<>
          <div className="text-muted-foreground">Manual placement (only for local coordinates with no known system — verify with control points). Cloud coordinate at the design origin:</div>
          <div className="grid grid-cols-3 gap-1">
            {(["x", "y", "z"] as const).map((k) => (
              <input key={k} type="number" step="any" value={o[k]} onChange={(e) => updateSettings({ origin: { x: o.x, y: o.y, z: o.z, [k]: Number(e.target.value) } })} className="h-6 rounded border border-border bg-background px-1 font-mono" title={k.toUpperCase()} />
            ))}
          </div>
          <label className="flex items-center gap-1.5">Rotation
            <input type="range" min={-180} max={180} step={0.1} value={set.rotation_deg} onChange={(e) => updateSettings({ rotation_deg: Number(e.target.value) })} className="flex-1" />
            <input type="number" step={0.001} value={Number(set.rotation_deg.toFixed(4))} onChange={(e) => updateSettings({ rotation_deg: Number(e.target.value) || 0 })} className="h-6 w-20 rounded border border-border bg-background px-1 font-mono" />°
          </label>
          <div className="flex gap-1 flex-wrap">
            {[-1, -0.1, 0.1, 1].map((d) => <button key={d} onClick={() => updateSettings({ rotation_deg: set.rotation_deg + d })} className="h-6 px-1.5 rounded border border-border hover:bg-accent">{d > 0 ? "+" : ""}{d}°</button>)}
            <span className="w-2" />
            {([["W", -1, 0], ["E", 1, 0], ["S", 0, -1], ["N", 0, 1]] as const).map(([l, dx, dy]) => (
              <button key={l} onClick={() => { const st = 0.1 / unitToM(set); updateSettings({ origin: { x: o.x - dx * st, y: o.y - dy * st, z: o.z } }); }} className="h-6 px-1.5 rounded border border-border hover:bg-accent" title="Move the cloud 0.1 m">{l}</button>
            ))}
          </div>
          {(set.origin || set.rotation_deg !== 0) && <button onClick={() => updateSettings({ origin: null, rotation_deg: 0, alignNote: null })} className="underline text-muted-foreground">Reset to cloud centre</button>}
          </>)}
        </div>
      )}

      {/* Clearance */}
      <div className="rounded border border-border p-2 space-y-1.5">
        <div className="flex items-center justify-between">
          <span className="font-semibold">Ground clearance</span>
          <button onClick={downloadCsv} disabled={!res?.spans.length} className="h-6 px-2 rounded border border-border inline-flex items-center gap-1 hover:bg-accent disabled:opacity-40"><Download className="w-3 h-3" /> CSV</button>
        </div>
        <div className="grid grid-cols-2 gap-1.5">
          <select value={surface} onChange={(e) => onSurface(e.target.value as ClearanceSurface)} className="h-6 rounded border border-border bg-background">
            {SURFACES.map((x) => <option key={x.id} value={x.id}>{x.label}</option>)}
          </select>
          <label className="flex items-center gap-1">Warn margin ft<input type="number" step={0.1} min={0} value={set.warnMargin_ft} onChange={(e) => updateSettings({ warnMargin_ft: Number(e.target.value) || 0 })} className="h-6 w-full rounded border border-border bg-background px-1" /></label>
          <label className="flex items-center gap-1">Min. if no NESC ft<input type="number" step={0.5} min={0} placeholder="none" value={set.minClearance_ft ?? ""} onChange={(e) => updateSettings({ minClearance_ft: e.target.value === "" ? null : Number(e.target.value) })} className="h-6 w-full rounded border border-border bg-background px-1" /></label>
          <label className="flex items-center gap-1">Search radius<input type="number" step={0.25} min={0.1} value={set.corridor} onChange={(e) => updateSettings({ corridor: Number(e.target.value) || 1 })} className="h-6 w-full rounded border border-border bg-background px-1" /></label>
        </div>
        {res && (report.status === "FAILED" || report.status === "NEEDS INPUT") ? <div className="text-warning-foreground">Clearances are on hold until the point cloud is matched to the design ({report.status}).</div> : !res ? <div className="text-muted-foreground">Load a point cloud to check clearances.</div> : (
          <ul className="space-y-1 max-h-72 overflow-y-auto">
            {res.spans.length === 0 && <li className="text-muted-foreground">No spans in the design.</li>}
            {res.spans.map((r) => (
              <li key={r.spanId} className="rounded border border-border p-1.5">
                <div className="flex items-center justify-between gap-1">
                  <span className="font-medium">{r.fromLabel} → {r.toLabel} <span className="text-muted-foreground font-normal">{r.conductor} · {fmt(r.span_ft, 1)} ft</span></span>
                  <span className={cn("px-1.5 rounded font-semibold", STATUS_CLS[r.status])}>{r.status === "needs_review" ? "REVIEW" : r.status.toUpperCase()}</span>
                </div>
                <div>Min {fmt(r.minClearance_ft)} ft ({fmt(r.minClearance_ft != null ? r.minClearance_ft * 0.3048 : null)} m) · max {fmt(r.maxClearance_ft)} ft · required {fmt(r.required_ft, 1)} ft{r.uncertainty_ft ? ` · ±${fmt(r.uncertainty_ft)} ft ground spread` : ""}</div>
                {r.minAt && <div className="text-muted-foreground font-mono">at station {fmt(r.minAt.station_ft, 1)} ft · X {fmt(r.minAt.X, 2)} Y {fmt(r.minAt.Y, 2)} · cable {fmt(r.minAt.cable_m)} m · ground {fmt(r.minAt.ground_m)} m</div>}
                <div className="text-muted-foreground">Ground {r.fromLabel} {fmt(r.groundA_m)} m · {r.toLabel} {fmt(r.groundB_m)} m</div>
                <div className="text-muted-foreground">Cloud cable points: {r.cloudCablePoints ? `${r.cloudCablePoints.toLocaleString()} · measured min ${fmt(r.cloudMinClearance_ft)} ft` : "none found along this span"}</div>
                {r.issues.map((x, i) => <div key={i} className="text-warning-foreground">⚠ {x}</div>)}
              </li>
            ))}
            {res.poles.map((p) => (
              <li key={p.poleId} className="text-muted-foreground">
                {p.label}: ground {fmt(p.ground_m)} m · design {fmt(p.designHeight_ft, 1)} ft above ground · cloud {p.cloudHeight_ft != null ? `${fmt(p.cloudHeight_ft, 1)} ft (${p.cloudPolePoints} pts)` : "no pole points"}
              </li>
            ))}
          </ul>
        )}
        <div className="flex gap-2 text-[10px]">
          <span className="text-success">● pass</span><span className="text-warning-foreground">● warning</span><span className="text-destructive">● fail</span><span className="text-muted-foreground">● needs review</span>
        </div>
      </div>
    </div>
  );
}
