// Enterprise DXF + CSV network import wizard.
// Steps: files → network type → CRS → routes/placement → CSV mapping →
// validation → commit. Nothing is written into the design until the user
// confirms on the validation step.

import { useCallback, useMemo, useState } from "react";
import { toast } from "sonner";
import {
  X, Upload, Loader2, AlertTriangle, CheckCircle2, Info, ChevronRight, ChevronLeft, Wand2,
} from "lucide-react";
import proj4 from "proj4";
import { cn } from "@/lib/utils";
import { importFile, type ImportResult } from "@/lib/importers";
import { CRS_OPTIONS } from "@/lib/coordinate-systems";
import { NETWORK_TYPES, findNetworkType, type NetworkTypeId } from "@/lib/network/network-types";
import { detectDxfCrs, utmForLatLng, type DxfCrsDetection } from "@/lib/network/dxf-crs";
import {
  parseSpreadsheetToCsvTable, autoMapColumns, detectCoordinateFormat, mapRows, POLE_FIELDS,
  type CsvTable, type ColumnMapping, type CsvPoleRecord, type PoleField,
} from "@/lib/network/csv";
import {
  detectRoutes, routeLayerSummary, placePoles, mergeCsv, validateNetwork, autoFix,
  type NetworkModel, type NetworkRoute, type ValidationReport,
} from "@/lib/network/routes";
import {
  parsePoleSchedule, buildScheduleDesign,
  type PoleSchedule, type BuildResult,
} from "@/lib/network/pole-schedule";
import {
  collectScheduleInsulators, detectDrawingInsulators, applyInsulatorSelection,
  type DetectedInsulator,
} from "@/lib/network/insulators";
import type { PoleState, Span } from "@/components/pole-designer/types";
import { CoordinateSystemDialog } from "@/components/crs/CoordinateSystemDialog";
import { TransformWarningsBanner } from "@/components/crs/TransformWarningsBanner";
import {
  countPointsOutsideBbox,
  fetchScaleFactor,
  transformPointsBatched,
  type CrsDetails,
  type ScaleFactorResponse,
  type TransformResponse,
} from "@/lib/crs/api";
import { recordCrsAuditLog, uploadGridShiftFile, type ProjectCrsConfig } from "@/lib/crs/persistence";

export interface NetworkImportCommit {
  model?: NetworkModel;
  networkType: NetworkTypeId;
  crs: string;
  importResult?: ImportResult;
  /** Fully-built design produced by the Pole Schedule automation. */
  schedule?: { filename: string; poles: PoleState[]; spans: Span[] };
  /** Insulators detected in the drawing that the user kept selected. */
  insulators?: DetectedInsulator[];
}

interface Props {
  open: boolean;
  defaultCrs?: string;
  poleCount?: number;
  onClose: () => void;
  onCommit: (c: NetworkImportCommit) => void;
}

type Step = 0 | 1 | 2 | 3 | 4 | 5;
const STEP_LABELS = ["Files", "Network type", "Coordinate system", "Routes & poles", "CSV mapping", "Validate"];

export function NetworkImportWizard({ open, defaultCrs, poleCount = 0, onClose, onCommit }: Props) {
  const [step, setStep] = useState<Step>(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Pole Schedule automation (Excel / CSV workbook with POLE, EQUIPMENT,
  // GUY and CONDUCTOR sections). When present it takes over the wizard.
  const [scheduleFile, setScheduleFile] = useState<File | null>(null);
  const [schedule, setSchedule] = useState<PoleSchedule | null>(null);
  const [build, setBuild] = useState<BuildResult | null>(null);



  const [dxfFile, setDxfFile] = useState<File | null>(null);
  const [dxfResult, setDxfResult] = useState<ImportResult | null>(null);
  const [detection, setDetection] = useState<DxfCrsDetection | null>(null);

  const [csvFile, setCsvFile] = useState<File | null>(null);
  const [csvTable, setCsvTable] = useState<CsvTable | null>(null);
  const [mapping, setMapping] = useState<ColumnMapping>({});

  const [networkType, setNetworkType] = useState<NetworkTypeId>("proposed-distribution");
  const [crs, setCrs] = useState<string>(defaultCrs ?? "EPSG:4326");
  const [selectedCrsConfig, setSelectedCrsConfig] = useState<ProjectCrsConfig | null>(null);
  const [crsDialogOpen, setCrsDialogOpen] = useState(false);
  const [crsTransformResult, setCrsTransformResult] = useState<TransformResponse | null>(null);
  const [crsScaleFactor, setCrsScaleFactor] = useState<ScaleFactorResponse | null>(null);
  const [outsideBboxCount, setOutsideBboxCount] = useState(0);
  const [transformProgress, setTransformProgress] = useState<{ done: number; total: number } | null>(null);
  const [redWarningProceeded, setRedWarningProceeded] = useState(false);
  const [manualMode, setManualMode] = useState(false);
  const [selectedLayers, setSelectedLayers] = useState<string[]>([]);
  const [tolerance, setTolerance] = useState(3);
  const [includeVertices, setIncludeVertices] = useState(true);
  const [model, setModel] = useState<NetworkModel | null>(null);
  // Per-insulator opt-out. Insulators are individually selectable in both the
  // schedule automation and the DXF/CSV path; the choice is kept for the whole
  // wizard session and applied when the import is committed.
  const [deselectedInsulators, setDeselectedInsulators] = useState<string[]>([]);
  const [report, setReport] = useState<ValidationReport | null>(null);

  const preset = findNetworkType(networkType);

  // ---------------------------------------------------------------- loaders
  const loadDxf = useCallback(async (f: File) => {
    setBusy(true); setError(null);
    try {
      const text = await f.text();
      const det = detectDxfCrs(text);
      setDetection(det);
      const res = await importFile(f, det.crs ? { dxf: { sourceCrs: det.crs } } : {});
      setDxfFile(f);
      setDxfResult(res);
      const resolved = det.crs || res.sourceCrs || "";
      if (resolved) setCrs(resolved);
    } catch (e) {
      setError((e as Error).message);
    } finally { setBusy(false); }
  }, []);

  const loadCsv = useCallback(async (f: File) => {
    setBusy(true); setError(null);
    try {
      const table = await parseSpreadsheetToCsvTable(f);
      if (!table.headers.length) throw new Error("Spreadsheet has no header row");
      setCsvFile(f);
      setCsvTable(table);
      setMapping(autoMapColumns(table.headers));
    } catch (e) {
      setError((e as Error).message);
    } finally { setBusy(false); }
  }, []);

  const loadSchedule = useCallback(async (f: File) => {
    setBusy(true); setError(null);
    try {
      const parsed = await parsePoleSchedule(f);
      const built = buildScheduleDesign(parsed, { startIndex: poleCount });
      setScheduleFile(f);
      setSchedule(parsed);
      setBuild(built);
    } catch (e) {
      setError(`Pole schedule could not be read: ${(e as Error).message}`);
    } finally { setBusy(false); }
  }, [poleCount]);

  const clearSchedule = () => { setScheduleFile(null); setSchedule(null); setBuild(null); };

  const scheduleInsulators = useMemo(
    () => (build ? collectScheduleInsulators(build.poles) : []),
    [build],
  );


  // ------------------------------------------------------------ derivations
  const allRoutes: NetworkRoute[] = useMemo(() => {
    if (!dxfResult) return [];
    return detectRoutes(dxfResult.featureCollection, { preset });
  }, [dxfResult, preset]);

  const layerSummary = useMemo(() => routeLayerSummary(allRoutes), [allRoutes]);

  const activeRoutes = useMemo(() => {
    if (!selectedLayers.length) return allRoutes;
    const set = new Set(selectedLayers);
    return allRoutes.filter((r) => set.has(r.layer));
  }, [allRoutes, selectedLayers]);

  const records: CsvPoleRecord[] = useMemo(
    () => (csvTable ? mapRows(csvTable, mapping, { crs }) : []),
    [csvTable, mapping, crs],
  );

  const coordFormat = useMemo(() => detectCoordinateFormat(mapping), [mapping]);
  const invalidCoordCount = useMemo(() => records.filter((r) => Boolean(r.coordError)).length, [records]);
  const sampleCoords = useMemo(() => {
    const xs: number[] = [];
    const ys: number[] = [];
    for (const r of records) {
      if (r.x != null && r.y != null) { xs.push(r.x); ys.push(r.y); }
      else if (r.lng != null && r.lat != null) { xs.push(r.lng); ys.push(r.lat); }
    }
    return xs.length ? { x: xs.slice(0, 500), y: ys.slice(0, 500) } : null;
  }, [records]);

  const runApiTransformCheck = useCallback(async (sourceCode: string, details: CrsDetails | null) => {
    if (!sourceCode || sourceCode === "UNKNOWN" || !sampleCoords?.x.length) return;
    const pts: [number, number][] = sampleCoords.x.map((x, i) => [x, sampleCoords.y[i] ?? 0]);
    setTransformProgress({ done: 0, total: pts.length });
    setRedWarningProceeded(false);
    try {
      const res = await transformPointsBatched(
        {
          source_crs: sourceCode,
          target_crs: defaultCrs ?? "EPSG:4326",
          points: pts,
          ...(details?.area_of_use?.bbox ? { bbox: details.area_of_use.bbox } : {}),
        },
        (done, total) => setTransformProgress({ done, total }),
      );
      setCrsTransformResult(res);
      const outside = countPointsOutsideBbox(res.points, details?.area_of_use?.bbox);
      setOutsideBboxCount(outside);
      if (res.points.length) {
        const midLon = res.points.reduce((s, p) => s + p[0], 0) / res.points.length;
        const midLat = res.points.reduce((s, p) => s + p[1], 0) / res.points.length;
        fetchScaleFactor({ crs: sourceCode, lon: midLon, lat: midLat })
          .then(setCrsScaleFactor)
          .catch(() => setCrsScaleFactor(null));
      }
      void recordCrsAuditLog({
        sourceCrs: sourceCode,
        targetCrs: defaultCrs ?? "EPSG:4326",
        operation: res.operation.description || "CRS API transform",
        accuracy_m: res.operation.accuracy_m,
        gridFiles: res.operation.grids_needed,
        pointCount: pts.length,
        warnings: res.warnings,
      });
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setTransformProgress(null);
    }
  }, [defaultCrs, sampleCoords]);

  const hasBlockingRedWarning = Boolean(
    crsTransformResult?.warnings.some((w) => w.level.toLowerCase() === "red") && !redWarningProceeded,
  );

  const projectXY = useCallback((x: number, y: number) => {
    if (!crs || crs === "EPSG:4326") return { lng: x, lat: y };
    try {
      const [lng, lat] = proj4(crs, "EPSG:4326", [x, y]);
      return { lng, lat };
    } catch { return null; }
  }, [crs]);

  const buildModel = useCallback(() => {
    const poles = placePoles(activeRoutes, {
      tolerance_ft: tolerance,
      includeVertices,
      labelPrefix: preset.defaults.labelPrefix,
    });
    const merged = records.length
      ? mergeCsv(poles, activeRoutes, records, { tolerance_ft: Math.max(tolerance, 25), projectXY, labelPrefix: preset.defaults.labelPrefix })
      : { poles, report: null };
    const m: NetworkModel = { routes: activeRoutes, poles: merged.poles };
    setModel(m);
    setReport(validateNetwork({
      routes: m.routes, poles: m.poles, records, preset, crs,
      unsupportedEntities: dxfResult?.warnings.filter((w) => w.code === "unsupported").map((w) => w.message),
      tolerance_ft: tolerance,
    }));
    if (merged.report) {
      const r = merged.report;
      toast.info(`CSV merge: ${r.matchedByNumber} by number, ${r.matchedByCoords} by coordinates, ${r.snappedToRoute} snapped, ${r.created} created`);
    }
    return m;
  }, [activeRoutes, tolerance, includeVertices, preset, records, projectXY, crs, dxfResult]);

  const drawingInsulators = useMemo(
    () => detectDrawingInsulators(dxfResult?.featureCollection, model?.poles ?? []),
    [dxfResult, model],
  );

  const toggleInsulator = useCallback((id: string, on: boolean) => {
    setDeselectedInsulators((prev) => (on ? prev.filter((x) => x !== id) : prev.includes(id) ? prev : [...prev, id]));
  }, []);
  const setAllInsulators = useCallback((list: DetectedInsulator[], on: boolean) => {
    const ids = list.map((i) => i.id);
    setDeselectedInsulators((prev) => (on ? prev.filter((x) => !ids.includes(x)) : Array.from(new Set([...prev, ...ids]))));
  }, []);

  const runAutoFix = () => {
    if (!model) return;
    const { model: fixedModel, fixed } = autoFix(model);
    setModel(fixedModel);
    setReport(validateNetwork({ routes: fixedModel.routes, poles: fixedModel.poles, records, preset, crs, tolerance_ft: tolerance }));
    toast.success(`Auto-fix applied to ${fixed} item(s)`);
  };

  const reset = () => {
    setStep(0); setBusy(false); setError(null);
    setDxfFile(null); setDxfResult(null); setDetection(null);
    setCsvFile(null); setCsvTable(null); setMapping({});
    setSelectedLayers([]); setModel(null); setReport(null);
    setDeselectedInsulators([]);
    clearSchedule();
  };


  const canNext = (() => {
    if (step === 0) return !!dxfResult || !!csvTable;
    if (step === 2) return !!crs;
    if (step === 3) return activeRoutes.length > 0 || records.length > 0;
    return true;
  })();

  const goNext = () => {
    setError(null);
    if (step === 3) { buildModel(); setStep(csvTable ? 4 : 5); return; }
    if (step === 4) { buildModel(); setStep(5); return; }
    setStep((s) => Math.min(5, (s + 1)) as Step);
  };
  const goBack = () => setStep((s) => Math.max(0, (s === 5 && !csvTable ? 3 : s - 1)) as Step);

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 bg-black/60 grid place-items-center p-4">
      <div className="w-full max-w-4xl bg-surface border border-border rounded-xl shadow-elevation-3 max-h-[90vh] flex flex-col">
        <header className="flex items-center justify-between px-4 py-3 border-b border-border">
          <div>
            <h2 className="text-sm font-semibold">Utility network import — DXF &amp; CSV</h2>
            <p className="text-[11px] text-muted-foreground">Distribution · Transmission · Communication</p>
          </div>
          <button onClick={() => { reset(); onClose(); }} className="p-1 rounded hover:bg-accent"><X className="w-4 h-4" /></button>
        </header>

        {/* Stepper */}
        {!schedule && (
        <div className="flex items-center gap-1 px-4 py-2 border-b border-border overflow-x-auto">
          {STEP_LABELS.map((l, i) => (
            <div key={l} className={cn("flex items-center gap-1 text-[11px] whitespace-nowrap px-2 py-1 rounded",
              i === step ? "bg-primary text-primary-foreground font-medium" : i < step ? "text-emerald-500" : "text-muted-foreground")}>
              <span className="tabular-nums">{i + 1}.</span> {l}
              {i < STEP_LABELS.length - 1 && <ChevronRight className="w-3 h-3 opacity-40" />}
            </div>
          ))}
        </div>
        )}

        <div className="p-4 overflow-auto flex-1 space-y-4 text-sm">
          {error && (
            <div className="flex items-center gap-2 px-3 py-2 rounded border border-destructive/40 bg-destructive/5 text-xs">
              <AlertTriangle className="w-3.5 h-3.5 text-destructive" /> {error}
            </div>
          )}

          {schedule && build && (
            <ScheduleReview
              filename={scheduleFile?.name ?? schedule.filename}
              schedule={schedule}
              build={build}
              insulators={scheduleInsulators}
              deselected={deselectedInsulators}
              onToggleInsulator={toggleInsulator}
              onSetAllInsulators={setAllInsulators}
              onClear={clearSchedule}
            />
          )}

          {/* -------------------------------------------------- Step 0 files */}
          {!schedule && step === 0 && (
            <div className="grid md:grid-cols-2 gap-4">
              <FileDrop
                title="Pole schedule (Excel / CSV) — full automation"
                hint="XLSX/CSV with POLE, EQUIPMENT, GUY and CONDUCTOR sheets — builds poles, equipment, guys and conductors automatically"
                accept=".xlsx,.xls,.csv"
                file={scheduleFile} busy={busy}
                onFile={loadSchedule}
                onClear={clearSchedule}
                summary={build ? `${build.stats.poles} pole(s) · ${build.stats.conductors} conductor(s)` : undefined}
              />

              <FileDrop
                title="DXF / CAD drawing"
                hint="DXF, DWG, SHP, KML, KMZ, GeoJSON — route lines and structure points"
                accept=".dxf,.dwg,.shp,.zip,.kml,.kmz,.geojson,.json"
                file={dxfFile} busy={busy}
                onFile={loadDxf}
                onClear={() => { setDxfFile(null); setDxfResult(null); setDetection(null); }}
                summary={dxfResult ? `${dxfResult.featureCollection.features.length} feature(s) · ${dxfResult.layers.length} layer(s)` : undefined}
              />
              <FileDrop
                title="CSV / Excel pole schedule"
                hint="CSV or Excel with Latitude/Longitude, Google Maps Coordinates, or X/Y columns…"
                accept=".csv,.txt,.tsv,.xlsx,.xls"
                file={csvFile} busy={busy}
                onFile={loadCsv}
                onClear={() => { setCsvFile(null); setCsvTable(null); setMapping({}); }}
                summary={csvTable ? `${csvTable.rows.length} row(s) · ${csvTable.headers.length} column(s)` : undefined}
              />
              <p className="md:col-span-2 text-[11px] text-muted-foreground">
                Either file alone is enough. Supply both to merge the CAD geometry with the pole schedule.
              </p>
            </div>
          )}

          {/* --------------------------------------------- Step 1 network type */}
          {step === 1 && (
            <div className="grid sm:grid-cols-2 gap-2">
              {NETWORK_TYPES.map((t) => (
                <button key={t.id} onClick={() => setNetworkType(t.id)}
                  className={cn("text-left rounded-lg border p-3 transition",
                    networkType === t.id ? "border-primary bg-primary/5" : "border-border hover:bg-accent")}>
                  <div className="flex items-center gap-2">
                    <span className="w-3 h-3 rounded-full" style={{ background: t.color }} />
                    <span className="text-xs font-semibold">{t.label}</span>
                  </div>
                  <div className="mt-1 text-[11px] text-muted-foreground">
                    {t.defaults.height_ft} ft {t.defaults.material} {t.defaults.poleClass} · span {t.rules.minSpan_ft}–{t.rules.maxSpan_ft} ft
                  </div>
                  <div className="mt-1 text-[10px] text-muted-foreground truncate">{t.equipment.join(", ")}</div>
                </button>
              ))}
            </div>
          )}

          {/* ------------------------------------------------------ Step 2 CRS */}
          {step === 2 && (
            <div className="space-y-3">
              {detection && (
                <div className={cn("flex items-start gap-2 px-3 py-2 rounded border text-xs",
                  detection.confidence === "high" ? "border-emerald-500/40 bg-emerald-500/5"
                  : detection.confidence === "none" ? "border-warning/40 bg-warning/5" : "border-border bg-muted")}>
                  <Info className="w-3.5 h-3.5 mt-0.5" />
                  <div>
                    <div className="font-medium">Auto-detection: {detection.confidence}</div>
                    <div className="text-muted-foreground">{detection.evidence}</div>
                  </div>
                </div>
              )}
              <label className="block text-xs">
                <span className="mb-1 block font-medium">Source / project coordinate system</span>
                <div className="flex gap-2">
                  <select value={crs} onChange={(e) => setCrs(e.target.value)} className="flex-1 rounded-md border border-input bg-background px-2 py-1.5">
                    {!CRS_OPTIONS.some((c) => c.code === crs) && crs && <option value={crs}>{crs} {selectedCrsConfig?.name ? `— ${selectedCrsConfig.name}` : "(selected)"}</option>}
                    {CRS_OPTIONS.map((c) => <option key={c.code} value={c.code}>{c.code} — {c.label}</option>)}
                  </select>
                  <button
                    type="button"
                    onClick={() => setCrsDialogOpen(true)}
                    className="shrink-0 rounded-md border border-primary/50 bg-primary/10 px-3 py-1.5 text-xs font-medium text-primary hover:bg-primary/20"
                  >
                    World CRS…
                  </button>
                </div>
              </label>
              {transformProgress && (
                <div className="space-y-1 text-[11px]">
                  <div className="flex justify-between text-muted-foreground">
                    <span>Reprojecting coordinates via CRS API…</span>
                    <span className="tabular-nums">{transformProgress.done} / {transformProgress.total}</span>
                  </div>
                  <div className="h-1.5 w-full rounded bg-muted overflow-hidden">
                    <div
                      className="h-full bg-primary transition-all"
                      style={{ width: `${Math.round((transformProgress.done / Math.max(1, transformProgress.total)) * 100)}%` }}
                    />
                  </div>
                </div>
              )}
              {crsTransformResult && (
                <TransformWarningsBanner
                  result={crsTransformResult}
                  scaleFactor={crsScaleFactor}
                  outsideBboxCount={outsideBboxCount}
                  redProceeded={redWarningProceeded}
                  onUploadGrid={() => {
                    const input = document.createElement("input");
                    input.type = "file";
                    input.onchange = () => {
                      const f = input.files?.[0];
                      if (!f) return;
                      void uploadGridShiftFile(f)
                        .then((u) => {
                          setSelectedCrsConfig((prev) => prev ? { ...prev, grid_file_id: u.id } : prev);
                          toast.success(`Uploaded grid file: ${u.filename}`);
                        })
                        .catch((e) => toast.error((e as Error).message));
                    };
                    input.click();
                  }}
                  onProceedAnyway={() => setRedWarningProceeded(true)}
                />
              )}
              {detection?.designPoint && (
                <button onClick={() => setCrs(utmForLatLng(detection.designPoint!.lat, detection.designPoint!.lng))}
                  className="text-[11px] underline text-muted-foreground">
                  Use suggested UTM zone for the drawing design point
                </button>
              )}
              <p className="text-[11px] text-muted-foreground">
                Coordinates are stored in WGS84 internally and written back in this CRS on export — values are never rounded or shifted.
              </p>
            </div>
          )}

          {/* -------------------------------------------- Step 3 routes/poles */}
          {step === 3 && (
            <div className="space-y-4">
              <div className="flex items-center gap-3 text-xs">
                <label className="inline-flex items-center gap-1.5">
                  <input type="radio" checked={!manualMode} onChange={() => setManualMode(false)} /> Automatic
                </label>
                <label className="inline-flex items-center gap-1.5">
                  <input type="radio" checked={manualMode} onChange={() => setManualMode(true)} /> Manual (choose layers)
                </label>
                <span className="text-muted-foreground ml-auto">{activeRoutes.length} route(s) detected</span>
              </div>

              {manualMode && (
                <div className="rounded border border-border divide-y divide-border max-h-48 overflow-auto">
                  {layerSummary.map((l) => (
                    <label key={l.layer} className="flex items-center gap-2 px-2 py-1.5 text-xs">
                      <input type="checkbox"
                        checked={selectedLayers.includes(l.layer)}
                        onChange={(e) => setSelectedLayers((prev) => e.target.checked ? [...prev, l.layer] : prev.filter((x) => x !== l.layer))} />
                      <span className="font-medium">{l.layer}</span>
                      <span className="ml-auto tabular-nums text-muted-foreground">{l.count}</span>
                    </label>
                  ))}
                  {!layerSummary.length && <div className="px-2 py-3 text-xs text-muted-foreground">No line work found in the drawing.</div>}
                </div>
              )}

              <div className="grid sm:grid-cols-2 gap-3">
                <label className="text-xs">
                  <span className="mb-1 block font-medium">Endpoint snap tolerance (ft)</span>
                  <input type="number" min={0.1} step={0.5} value={tolerance}
                    onChange={(e) => setTolerance(Math.max(0.1, Number(e.target.value) || 3))}
                    className="w-full rounded-md border border-input bg-background px-2 py-1.5" />
                </label>
                <label className="text-xs inline-flex items-end gap-2 pb-2">
                  <input type="checkbox" checked={includeVertices} onChange={(e) => setIncludeVertices(e.target.checked)} />
                  <span>Place a pole at every vertex (PI point), not just line ends</span>
                </label>
              </div>
              <p className="text-[11px] text-muted-foreground">
                Shared endpoints collapse into one pole, so Line 1 → Pole 1 / Pole 2 and Line 2 → Pole 2 / Pole 3 without duplicates.
              </p>
            </div>
          )}

          {/* --------------------------------------------- Step 4 CSV mapping */}
          {step === 4 && csvTable && (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
                <span>Map each column to a pole field. Unmapped columns are preserved as dynamic attributes.</span>
                <span className="inline-flex items-center gap-1.5 rounded border border-border bg-muted px-2 py-0.5 text-[11px] font-medium text-foreground">
                  Format:{" "}
                  {coordFormat === "combined"
                    ? "Combined Google Maps (Lat, Lng)"
                    : coordFormat === "separate"
                      ? "Separate Latitude / Longitude"
                      : coordFormat === "xy"
                        ? "GIS X / Y (X = Lng, Y = Lat)"
                        : "Not mapped"}
                </span>
              </div>
              <div className="rounded border border-border divide-y divide-border max-h-52 overflow-auto">
                {csvTable.headers.map((h) => (
                  <div key={h} className="grid grid-cols-[1fr_1.2fr_1fr] items-center gap-2 px-2 py-1.5 text-xs">
                    <span className="font-medium truncate" title={h}>{h}</span>
                    <select value={mapping[h] ?? "custom"}
                      onChange={(e) => setMapping((prev) => ({ ...prev, [h]: e.target.value as PoleField | "" | "custom" }))}
                      className="rounded-md border border-input bg-background px-2 py-1">
                      <option value="custom">Custom attribute</option>
                      <option value="">Ignore</option>
                      {POLE_FIELDS.map((f) => <option key={f.key} value={f.key}>{f.label}</option>)}
                    </select>
                    <span className="text-muted-foreground truncate">
                      {csvTable.rows[0]?.[csvTable.headers.indexOf(h)] ?? ""}
                    </span>
                  </div>
                ))}
              </div>
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-[11px]">
                  <span className="font-semibold uppercase text-muted-foreground">
                    Coordinate Import Preview ({records.length} row{records.length === 1 ? "" : "s"})
                  </span>
                  {invalidCoordCount > 0 ? (
                    <span className="text-destructive font-medium">{invalidCoordCount} row(s) have coordinate errors</span>
                  ) : (
                    <span className="text-emerald-600 dark:text-emerald-400 font-medium">All coordinates valid</span>
                  )}
                </div>
                <div className="rounded border border-border max-h-48 overflow-auto">
                  <table className="w-full text-[11px]">
                    <thead className="bg-muted sticky top-0">
                      <tr>
                        <Th>Row</Th>
                        <Th>Pole</Th>
                        <Th>Latitude</Th>
                        <Th>Longitude</Th>
                        <Th>Status</Th>
                      </tr>
                    </thead>
                    <tbody>
                      {records.slice(0, 100).map((r) => (
                        <tr key={r.rowIndex} className={cn("border-t border-border", r.coordError && "bg-destructive/5")}>
                          <Td>{r.rowIndex + 1}</Td>
                          <Td>{r.poleNumber ?? "—"}</Td>
                          <Td>{r.lat != null ? r.lat : "—"}</Td>
                          <Td>{r.lng != null ? r.lng : "—"}</Td>
                          <td className="px-2 py-1">
                            {r.coordError ? (
                              <span className="text-destructive font-medium">{r.coordError}</span>
                            ) : r.lat != null && r.lng != null ? (
                              <span className="text-emerald-600 dark:text-emerald-400">Valid</span>
                            ) : r.x != null && r.y != null ? (
                              <span className="text-muted-foreground">Projected ({crs})</span>
                            ) : (
                              <span className="text-muted-foreground">No coords</span>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
              {csvTable.raggedRows.length > 0 && (
                <div className="text-[11px] text-warning">{csvTable.raggedRows.length} row(s) have a different column count and will be padded.</div>
              )}
            </div>
          )}

          {/* ------------------------------------------------- Step 5 validate */}
          {step === 5 && (
            <div className="space-y-3">
              <div className="grid grid-cols-3 gap-2 text-xs">
                <Stat k="Routes" v={model?.routes.length ?? 0} />
                <Stat k="Poles" v={model?.poles.length ?? 0} />
                <Stat k="CSV rows merged" v={records.length} />
              </div>

              {drawingInsulators.length > 0 && (
                <InsulatorPicker
                  insulators={drawingInsulators}
                  deselected={deselectedInsulators}
                  onToggle={toggleInsulator}
                  onSetAll={setAllInsulators}
                />
              )}

              {report && (
                <>
                  <div className={cn("flex items-center gap-2 px-3 py-2 rounded border text-xs",
                    report.ok ? "border-emerald-500/40 bg-emerald-500/5" : "border-destructive/40 bg-destructive/5")}>
                    {report.ok ? <CheckCircle2 className="w-4 h-4 text-emerald-500" /> : <AlertTriangle className="w-4 h-4 text-destructive" />}
                    <span className="font-medium">
                      {report.ok ? "Ready to import" : `${report.errors} error(s) must be resolved`}
                    </span>
                    <span className="text-muted-foreground">{report.warnings} warning(s)</span>
                    {report.issues.some((i) => i.fixable) && (
                      <button onClick={runAutoFix} className="ml-auto inline-flex items-center gap-1 px-2 py-1 rounded border border-border hover:bg-accent">
                        <Wand2 className="w-3 h-3" /> Auto-fix
                      </button>
                    )}
                  </div>

                  <div className="rounded border border-border divide-y divide-border max-h-64 overflow-auto">
                    {report.issues.map((i, idx) => (
                      <div key={idx} className="flex items-start gap-2 px-2 py-1.5 text-xs">
                        <span className={cn("mt-0.5 w-1.5 h-1.5 rounded-full shrink-0",
                          i.severity === "error" ? "bg-destructive" : i.severity === "warning" ? "bg-warning" : "bg-muted-foreground")} />
                        <span className="flex-1">{i.message}</span>
                        {i.fixable && <span className="text-[10px] text-muted-foreground">fixable</span>}
                      </div>
                    ))}
                    {!report.issues.length && <div className="px-2 py-3 text-xs text-muted-foreground">No issues detected.</div>}
                  </div>

                  <div className="rounded border border-border max-h-48 overflow-auto">
                    <table className="w-full text-[11px]">
                      <thead className="bg-muted sticky top-0">
                        <tr><Th>Pole</Th><Th>Latitude</Th><Th>Longitude</Th><Th>Elev</Th><Th>Source</Th></tr>
                      </thead>
                      <tbody>
                        {(model?.poles ?? []).slice(0, 200).map((p) => (
                          <tr key={p.id} className="border-t border-border">
                            <Td>{p.poleNumber}</Td><Td>{p.lat.toFixed(8)}</Td><Td>{p.lng.toFixed(8)}</Td>
                            <Td>{p.z != null ? p.z.toFixed(2) : "—"}</Td><Td>{p.source}</Td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </>
              )}
            </div>
          )}
        </div>

        <footer className="flex items-center gap-2 px-4 py-3 border-t border-border">
          <button onClick={() => { reset(); onClose(); }} className="text-xs px-3 py-1.5 rounded border border-border hover:bg-accent">Cancel</button>
          <div className="ml-auto flex items-center gap-2">
            {schedule && build && (
              <button
                onClick={() => {
                  const sel = applyInsulatorSelection(build.poles, build.spans, deselectedInsulators);
                  onCommit({
                    networkType, crs,
                    schedule: { filename: scheduleFile?.name ?? schedule.filename, poles: sel.poles, spans: sel.spans },
                  });
                  reset(); onClose();
                }}
                disabled={!build.poles.length}
                className="text-xs px-3 py-1.5 rounded bg-primary text-primary-foreground hover:bg-primary-hover disabled:opacity-50">
                Place {build.stats.poles} pole(s), {build.stats.equipment + build.stats.guys} attachment(s), {scheduleInsulators.filter((i) => !deselectedInsulators.includes(i.id)).length} insulator(s), {build.stats.conductors} conductor(s)
              </button>
            )}
            {!schedule && step > 0 && (
              <button onClick={goBack} className="text-xs px-3 py-1.5 rounded border border-border hover:bg-accent inline-flex items-center gap-1">
                <ChevronLeft className="w-3 h-3" /> Back
              </button>
            )}
            {!schedule && step < 5 && (
              <button onClick={goNext} disabled={!canNext || busy}
                className="text-xs px-3 py-1.5 rounded bg-primary text-primary-foreground hover:bg-primary-hover disabled:opacity-50 inline-flex items-center gap-1">
                {busy && <Loader2 className="w-3 h-3 animate-spin" />} Next <ChevronRight className="w-3 h-3" />
              </button>
            )}

            {step === 5 && (
              <button
                onClick={() => {
                  if (!model) return;
                  onCommit({
                    model, networkType, crs, importResult: dxfResult ?? undefined,
                    insulators: drawingInsulators.filter((i) => !deselectedInsulators.includes(i.id)),
                  });
                  reset(); onClose();
                }}
                disabled={!model || !report?.ok || hasBlockingRedWarning}
                className="text-xs px-3 py-1.5 rounded bg-primary text-primary-foreground hover:bg-primary-hover disabled:opacity-50">
                Import {model?.poles.length ?? 0} pole(s)
              </button>
            )}
          </div>
        </footer>
      </div>
      <CoordinateSystemDialog
        open={crsDialogOpen}
        initialCrs={selectedCrsConfig}
        projectCrsId={defaultCrs ?? "EPSG:4326"}
        sampleCoords={sampleCoords}
        onClose={() => setCrsDialogOpen(false)}
        onConfirm={(cfg, det) => {
          setSelectedCrsConfig(cfg);
          if (cfg.id && cfg.id !== "UNKNOWN") {
            setCrs(cfg.id);
            void runApiTransformCheck(cfg.id, det);
          }
        }}
      />
    </div>
  );
}

function FileDrop({
  title, hint, accept, file, busy, summary, onFile, onClear,
}: {
  title: string; hint: string; accept: string; file: File | null; busy: boolean;
  summary?: string; onFile: (f: File) => void; onClear: () => void;
}) {
  return (
    <div className="rounded-lg border border-border p-3">
      <div className="flex items-center justify-between mb-2">
        <span className="text-xs font-semibold">{title}</span>
        {file && <button onClick={onClear} className="text-[11px] underline text-muted-foreground">Clear</button>}
      </div>
      {!file ? (
        <label onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => { e.preventDefault(); const f = e.dataTransfer.files?.[0]; if (f) onFile(f); }}
          className="block cursor-pointer border-2 border-dashed border-border rounded-lg p-6 text-center hover:border-primary transition">
          {busy ? <Loader2 className="w-5 h-5 mx-auto mb-2 animate-spin" /> : <Upload className="w-5 h-5 mx-auto mb-2 text-muted-foreground" />}
          <div className="text-xs font-medium">Drop or browse</div>
          <div className="text-[10px] text-muted-foreground mt-1">{hint}</div>
          <input type="file" className="hidden" accept={accept}
            onChange={(e) => { const f = e.target.files?.[0]; if (f) onFile(f); }} />
        </label>
      ) : (
        <div className="text-xs">
          <div className="font-medium truncate">{file.name}</div>
          <div className="text-[11px] text-muted-foreground">{(file.size / 1024).toFixed(1)} KB{summary ? ` · ${summary}` : ""}</div>
        </div>
      )}
    </div>
  );
}

/**
 * Individually selectable insulator list. Every insulator is its own row with
 * its own checkbox — never a single grouped toggle for all of them.
 */
function InsulatorPicker({
  insulators, deselected, onToggle, onSetAll,
}: {
  insulators: DetectedInsulator[];
  deselected: string[];
  onToggle: (id: string, on: boolean) => void;
  onSetAll: (list: DetectedInsulator[], on: boolean) => void;
}) {
  const kept = insulators.filter((i) => !deselected.includes(i.id)).length;
  return (
    <div className="space-y-1">
      <div className="flex items-center gap-2">
        <div className="text-[11px] font-semibold uppercase text-muted-foreground">
          Insulators detected ({kept} of {insulators.length} selected)
        </div>
        <div className="ml-auto flex items-center gap-2 text-[11px]">
          <button onClick={() => onSetAll(insulators, true)} className="underline text-muted-foreground">Select all</button>
          <button onClick={() => onSetAll(insulators, false)} className="underline text-muted-foreground">Deselect all</button>
        </div>
      </div>
      <div className="rounded border border-border max-h-56 overflow-auto divide-y divide-border">
        {insulators.map((i) => {
          const on = !deselected.includes(i.id);
          return (
            <label key={i.id} className={cn("flex items-center gap-2 px-2 py-1.5 text-[11px]", !on && "opacity-50")}>
              <input type="checkbox" checked={on} onChange={(e) => onToggle(i.id, e.target.checked)} />
              <span className="font-medium truncate">{i.name}</span>
              <span className="text-muted-foreground truncate">
                {i.poleLabel}
                {i.crossarmName ? ` · ${i.crossarmName}` : ""}
                {i.slot != null ? ` · slot ${i.slot + 1}` : ""}
                {i.phase ? ` · Φ${i.phase}` : ""}
              </span>
              <span className="ml-auto text-muted-foreground tabular-nums">
                {i.heightFromTop_ft != null ? `${i.heightFromTop_ft.toFixed(1)} ft from top` : i.layer ?? ""}
              </span>
            </label>
          );
        })}
      </div>
      <p className="text-[11px] text-muted-foreground">
        Each insulator is a separate object with its own ID. Deselected insulators are left out of the import
        (together with any conductor that ended on them); selected ones stay individually editable afterwards.
      </p>
    </div>
  );
}

function Stat({ k, v }: { k: string; v: number }) {
  return (
    <div className="rounded border border-border px-2 py-1.5">
      <div className="text-[10px] uppercase text-muted-foreground">{k}</div>
      <div className="font-semibold tabular-nums">{v}</div>
    </div>
  );
}
function Th({ children }: { children: React.ReactNode }) {
  return <th className="text-left font-medium px-2 py-1 text-muted-foreground">{children}</th>;
}
function Td({ children }: { children: React.ReactNode }) {
  return <td className="px-2 py-1 tabular-nums">{children}</td>;
}

// --------------------------------------------------- pole schedule review UI

function ScheduleReview({
  filename, schedule, build, insulators, deselected, onToggleInsulator, onSetAllInsulators, onClear,
}: {
  filename: string;
  schedule: PoleSchedule;
  build: BuildResult;
  insulators: DetectedInsulator[];
  deselected: string[];
  onToggleInsulator: (id: string, on: boolean) => void;
  onSetAllInsulators: (list: DetectedInsulator[], on: boolean) => void;
  onClear: () => void;
}) {
  const issues = [...schedule.issues, ...build.issues];
  const errors = issues.filter((i) => i.level === "error");
  const warnings = issues.filter((i) => i.level === "warning");
  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <div>
          <div className="text-xs font-semibold">{filename}</div>
          <div className="text-[11px] text-muted-foreground">
            {schedule.sheetsSeen.map((s) => `${s.name} (${s.kind}, ${s.rows})`).join(" · ")}
          </div>
        </div>
        <button onClick={onClear} className="text-[11px] underline text-muted-foreground">Choose another file</button>
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-6 gap-2">
        <Stat k="Poles" v={build.stats.poles} />
        <Stat k="Equipment" v={build.stats.equipment} />
        <Stat k="Insulators" v={insulators.filter((i) => !deselected.includes(i.id)).length} />
        <Stat k="Guys" v={build.stats.guys} />
        <Stat k="Conductors" v={build.stats.conductors} />
        <Stat k="Endpoints" v={build.stats.endpoints} />
      </div>

      <div className={cn("flex items-start gap-2 px-3 py-2 rounded border text-xs",
        errors.length ? "border-destructive/40 bg-destructive/5" : "border-emerald-500/40 bg-emerald-500/5")}>
        {errors.length ? <AlertTriangle className="w-3.5 h-3.5 text-destructive mt-0.5" /> : <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500 mt-0.5" />}
        <div>
          <div className="font-medium">
            {errors.length ? `${errors.length} record(s) could not be built` : "All records validated"}
            {warnings.length ? ` · ${warnings.length} warning(s)` : ""}
          </div>
          <div className="text-muted-foreground">
            {errors.length
              ? "Fix the rows below in the workbook and re-upload, or import the valid records now — nothing is skipped silently."
              : "Poles, equipment, guys and conductors will be placed with the exact IDs, coordinates and attributes from the file."}
          </div>
        </div>
      </div>

      {issues.length > 0 && (
        <div className="rounded border border-border max-h-56 overflow-auto">
          <table className="w-full text-[11px]">
            <thead className="bg-muted sticky top-0">
              <tr><Th>Level</Th><Th>Sheet</Th><Th>Row</Th><Th>Detail</Th></tr>
            </thead>
            <tbody>
              {issues.map((i, k) => (
                <tr key={k} className="border-t border-border align-top">
                  <Td>
                    <span className={i.level === "error" ? "text-destructive font-medium" : "text-warning font-medium"}>{i.level}</span>
                  </Td>
                  <Td>{i.sheet}</Td>
                  <Td>{i.row ?? "—"}</Td>
                  <td className="px-2 py-1">{i.message}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {insulators.length > 0 && (
        <InsulatorPicker
          insulators={insulators}
          deselected={deselected}
          onToggle={onToggleInsulator}
          onSetAll={onSetAllInsulators}
        />
      )}

      <div>
        <div className="text-[11px] font-semibold uppercase text-muted-foreground mb-1">Poles to place</div>
        <div className="rounded border border-border max-h-48 overflow-auto">
          <table className="w-full text-[11px]">
            <thead className="bg-muted sticky top-0">
              <tr><Th>Pole</Th><Th>Latitude</Th><Th>Longitude</Th><Th>Height</Th><Th>Class</Th><Th>Attachments</Th></tr>
            </thead>
            <tbody>
              {build.poles.slice(0, 300).map((p) => (
                <tr key={p.id} className="border-t border-border">
                  <Td>{p.label}</Td>
                  <Td>{p.gpsLat != null ? p.gpsLat.toFixed(8) : "—"}</Td>
                  <Td>{p.gpsLng != null ? p.gpsLng.toFixed(8) : "—"}</Td>
                  <Td>{p.height_ft} ft</Td>
                  <Td>{p.poleClass}</Td>
                  <Td>{p.attachments.length}</Td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {build.spans.length > 0 && (
        <div>
          <div className="text-[11px] font-semibold uppercase text-muted-foreground mb-1">Conductors to create</div>
          <div className="rounded border border-border max-h-40 overflow-auto">
            <table className="w-full text-[11px]">
              <thead className="bg-muted sticky top-0">
                <tr><Th>From</Th><Th>To</Th><Th>Class</Th><Th>Phase</Th><Th>Size</Th><Th>Span</Th><Th>Sag</Th></tr>
              </thead>
              <tbody>
                {build.spans.slice(0, 300).map((s) => {
                  const f = build.poles.find((p) => p.id === s.fromPoleId);
                  const t = build.poles.find((p) => p.id === s.toPoleId);
                  return (
                    <tr key={s.id} className="border-t border-border">
                      <Td>{f?.label}</Td><Td>{t?.label}</Td><Td>{s.conductorType}</Td><Td>{s.phase}</Td>
                      <Td>{s.size}</Td><Td>{s.span_ft} ft</Td><Td>{s.sag_ft} ft</Td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
