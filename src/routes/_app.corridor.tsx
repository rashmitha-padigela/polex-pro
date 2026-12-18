import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { lazy, Suspense, useCallback, useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import {
  AlertTriangle, Boxes, Columns2, Globe, Magnet, Map as MapIcon, MapPin,
  MousePointer2, Play, RotateCw, SlidersHorizontal, Trash2, Undo2, Wand2,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { CorridorMap } from "@/components/corridor/CorridorMap";
import { AttributePalette } from "@/components/corridor/AttributePalette";
import { PoleUnitTree } from "@/components/corridor/PoleUnitTree";
import { CoordinateSystemDialog } from "@/components/crs/CoordinateSystemDialog";
import {
  analyzeCorridor, deflectionDeg, toDesign, SIM_CASES, templateById,
  type CorridorPole, type CorridorSettings, type SimCase, type Status,
} from "@/lib/corridor/engine";
import {
  createDefaultPalette, instantiatePoleFromPalette, validatePalette, changePoleUnit,
  type CorridorAttributePalette,
} from "@/lib/corridor/palette";
import {
  createCorridorProjection, formatLatLng, formatProjected, suggestUtmCrs,
} from "@/lib/corridor/coords";
import {
  applyPaletteToExistingPoles, buildCorridorSpans, insertPoleIntoSpan, removePolesAndMerge,
} from "@/lib/corridor/spans";
import { loadProjectCrsConfig, saveProjectCrsConfig, type ProjectCrsConfig } from "@/lib/crs/persistence";
import { buildLocalProjectFile, PENDING_PROJECT_KEY } from "@/lib/local-project-file";
import { unitForAngle } from "@/lib/corridor/catalog";
import { corridorGround } from "@/lib/corridor/terrain";
import { WebTerrainControl } from "@/components/pole-designer/WebTerrainControl";
import { usePointCloud } from "@/lib/pointcloud/store";
import { ESCAPE_PRIORITY, useEscapeHandler } from "@/lib/escape-command";

const CorridorScene3D = lazy(() =>
  import("@/components/corridor/CorridorScene3D").then((m) => ({ default: m.CorridorScene3D })),
);

export const Route = createFileRoute("/_app/corridor")({
  head: () => ({
    meta: [
      { title: "Smart Corridor Designer — POLE X PRO" },
      { name: "description", content: "Place framed poles on terrain, drag to edit, and validate sag, clearance and loading live." },
      { property: "og:title", content: "Smart Corridor Designer — POLE X PRO" },
      { property: "og:description", content: "Interactive corridor design with live sag, clearance and loading checks." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: CorridorPage,
});

const STORE = "polex:corridor:v1";
type ViewMode = "2d" | "split" | "3d";
const badge: Record<Status, string> = {
  pass: "bg-success/15 text-success", warn: "bg-warning/15 text-warning",
  fail: "bg-destructive/15 text-destructive", review: "bg-muted text-muted-foreground",
};
const f1 = (n: number | null | undefined) => (n == null || !Number.isFinite(n) ? "—" : n.toFixed(1));
const DEFAULT_ORIGIN = { lat: 39.7684, lng: -86.1581 };

function CorridorPage() {
  const navigate = useNavigate();
  const [poles, setPoles] = useState<CorridorPole[]>([]);
  const [history, setHistory] = useState<CorridorPole[][]>([]);
  const [settings, setSettings] = useState<CorridorSettings>({ conductorId: "336-acsr-linnet", neutralId: "1/0-acsr-raven", tensionPctRTS: 0.2 });
  const [baseTemplate, setBaseTemplate] = useState("dist-tangent");
  const [autoFrame, setAutoFrame] = useState(false);
  const [sim, setSim] = useState<SimCase>("everyday");
  const [placing, setPlacing] = useState(false);
  const [snapping, setSnapping] = useState(true);
  const [viewMode, setViewMode] = useState<ViewMode>("split");
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [palette, setPalette] = useState<CorridorAttributePalette>(() => createDefaultPalette());
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [selectedEquipId, setSelectedEquipId] = useState<string | null>(null);
  const [projectCrs, setProjectCrs] = useState<ProjectCrsConfig>(() => suggestUtmCrs(DEFAULT_ORIGIN.lat, DEFAULT_ORIGIN.lng));
  const [crsCustomChosen, setCrsCustomChosen] = useState(false);
  const [combinedFactor, setCombinedFactor] = useState<number | undefined>(undefined);
  const pc = usePointCloud();
  const [catalogRevision, setCatalogRevision] = useState(0);
  useEffect(() => { const refresh = () => setCatalogRevision(v => v + 1); window.addEventListener("storage", refresh); window.addEventListener("focus", refresh); return () => { window.removeEventListener("storage", refresh); window.removeEventListener("focus", refresh); }; }, []);
  const [crsDialogOpen, setCrsDialogOpen] = useState(false);
  const [cursor, setCursor] = useState<{ lat: number; lng: number; snap: string | null } | null>(null);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    try {
      const savedCrs = loadProjectCrsConfig();
      if (savedCrs) { createCorridorProjection(savedCrs, DEFAULT_ORIGIN); setProjectCrs(savedCrs); setCrsCustomChosen(true); }
      const raw = localStorage.getItem(STORE);
      if (raw) {
        const d = JSON.parse(raw);
        setPoles(d.poles ?? []);
        if (d.settings) setSettings(d.settings);
        if (d.baseTemplate) setBaseTemplate(d.baseTemplate);
        if (d.palette) setPalette(d.palette);
        if (Number.isFinite(d.combinedFactor) && d.combinedFactor > 0) setCombinedFactor(d.combinedFactor);
      }
    } catch { /* ignore */ }
    setLoaded(true);
  }, []);
  useEffect(() => {
    if (loaded) localStorage.setItem(STORE, JSON.stringify({ poles, settings, baseTemplate, palette, combinedFactor }));
  }, [poles, settings, baseTemplate, palette, loaded, combinedFactor]);

  const originLatLng = useMemo(
    () => (poles[0] ? { lat: poles[0].lat, lng: poles[0].lng } : DEFAULT_ORIGIN),
    [poles[0]?.lat, poles[0]?.lng],
  );

  const proj = useMemo(
    () => createCorridorProjection(projectCrs, originLatLng, "Local", combinedFactor),
    [projectCrs, originLatLng, combinedFactor],
  );

  const commit = useCallback((next: CorridorPole[] | ((p: CorridorPole[]) => CorridorPole[])) => {
    setPoles((prev) => {
      setHistory((h) => [...h.slice(-49), prev]);
      let n = typeof next === "function" ? next(prev) : next;
      if (autoFrame) n = n.map((p, i) => {
        const candidate = unitForAngle(p.assemblyUnitCode ?? "", deflectionDeg(n, i, proj));
        return candidate.verified && candidate.code !== p.assemblyUnitCode ? changePoleUnit(p, candidate.code) : p;
      });
      return n;
    });
  }, [autoFrame, baseTemplate, proj]);

  const result = useMemo(() => analyzeCorridor(poles, settings, sim, proj), [poles, settings, sim, proj]);
  const corridorSpans = useMemo(() => buildCorridorSpans(poles, settings, sim, proj), [poles, settings, sim, proj, pc.version, catalogRevision]);
  const terrainDesign = useMemo(() => toDesign(poles, settings, proj), [poles, settings, proj, catalogRevision]);
  useEffect(() => {
    setPoles(prev => {
      let changed = false;
      const next = prev.map(p => {
        if (p.elevationSource === "Entered elevation") return p;
        const g = corridorGround(p.lat, p.lng);
        if (!g || (p.groundElev_ft === g.elevation_ft && p.elevationSource === g.source && p.elevationDatum === g.datum)) return p;
        changed = true; return { ...p, groundElev_ft: g.elevation_ft, elevationSource: g.source, elevationDatum: g.datum };
      });
      return changed ? next : prev;
    });
  }, [pc.version, poles]);
  const poleStatus = useMemo(() => Object.fromEntries(result.poles.map((r) => [r.id, r.status])) as Record<string, Status>, [result]);
  const mapSpans = useMemo(
    () => corridorSpans.map((s) => ({
      id: s.id, fromId: s.fromPoleId, toId: s.toPoleId, length_ft: s.horizontal_ft,
      wires: s.links.map((l) => ({
        phase: l.phase, role: l.role === "static" ? "shield" as const : l.role === "phase" ? "phase" as const : "neutral" as const,
        sag_ft: l.sag_ft, tension_lb: l.tension_lb, swing_deg: l.swing_deg,
        clearance_ft: l.clearance_ft, required_ft: l.required_ft, status: l.status,
      })),
      minClearance_ft: s.minClearance_ft, status: s.status, ...(s.note ? { note: s.note } : {}),
    })),
    [corridorSpans],
  );

  const addPole = (lat: number, lng: number, splitSpanId?: string) => {
    const v = validatePalette(palette);
    if (!v.valid) {
      toast.error(v.errors[0] ?? "Complete required fields in the Attribute Palette first.");
      setPaletteOpen(true);
      return;
    }
    let activeProj = proj;
    if (poles.length === 0 && !crsCustomChosen) {
      const autoUtm = suggestUtmCrs(lat, lng);
      setProjectCrs(autoUtm);
      activeProj = createCorridorProjection(autoUtm, { lat, lng }, "NAVD88");
    }
    const en = activeProj.latLngToProjected(lat, lng);
    const ground = corridorGround(lat, lng);
    commit((prev) => {
      const newPole = instantiatePoleFromPalette(
        palette,
        { lat, lng, easting: en.easting, northing: en.northing, crsId: activeProj.crs.id, groundElev_ft: null },
        prev,
      );
      if (ground) { newPole.groundElev_ft = ground.elevation_ft; newPole.elevationSource = ground.source; newPole.elevationDatum = ground.datum; }
      setSelected(new Set([newPole.id]));
      setSelectedEquipId(null);
      return splitSpanId ? insertPoleIntoSpan(prev, splitSpanId, newPole) : [...prev, newPole];
    });
    if (splitSpanId) toast.success("Inserted pole and split span automatically");
  };

  const movePole = (id: string, lat: number, lng: number) => {
    const en = proj.latLngToProjected(lat, lng);
    const ground = corridorGround(lat, lng);
    commit((prev) => prev.map((p) => (
      p.id === id ? { ...p, lat, lng, easting: en.easting, northing: en.northing, crsId: proj.crs.id, groundElev_ft: ground?.elevation_ft ?? null, elevationSource: ground?.source, elevationDatum: ground?.datum } : p
    )));
  };

  const updatePole = (id: string, patch: Partial<CorridorPole>) =>
    commit((prev) => prev.map((p) => (p.id === id ? { ...p, ...patch, ...(Object.hasOwn(patch, "groundElev_ft") && !patch.elevationSource ? { elevationSource: "Entered elevation", elevationDatum: "Unknown" } : {}) } : p)));

  const select = (id: string, add: boolean) => {
    setSelected((s) => {
      const n = new Set(add ? s : []);
      if (s.has(id) && add) n.delete(id); else n.add(id);
      return n;
    });
    setSelectedEquipId(null);
  };

  const selectEquip = (poleId: string, equipId: string) => {
    setSelected(new Set([poleId]));
    setSelectedEquipId(equipId);
  };

  const bulk = (patch: Partial<CorridorPole>) => {
    if (!selected.size) { toast.info("Select poles first (Shift-click to add more)"); return; }
    commit((prev) => prev.map((p) => (selected.has(p.id) ? { ...p, ...patch } : p)));
  };

  const removeSelected = () => {
    if (!selected.size) return;
    commit((prev) => removePolesAndMerge(prev, selected));
    setSelected(new Set());
    setSelectedEquipId(null);
  };

  const undo = useCallback(() => {
    setHistory((h) => {
      const last = h[h.length - 1];
      if (last) setPoles(last);
      return h.slice(0, -1);
    });
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
      if (e.key === "Enter" && placing) {
        e.preventDefault();
        setPlacing(false);
        toast.info("Finished pole route placement");
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") {
        e.preventDefault();
        undo();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [placing, undo]);

  useEscapeHandler(ESCAPE_PRIORITY.TOOL_MODE, () => {
    if (!placing) return false;
    setPlacing(false);
    return "Canceled pole placement preview";
  });
  useEscapeHandler(ESCAPE_PRIORITY.SELECTION, () => {
    if (!selected.size) return false;
    setSelected(new Set());
    setSelectedEquipId(null);
    return "Selection cleared";
  });

  const handleStartRoute = () => setPaletteOpen(true);

  const handleApplyPalette = (scope: "next" | "selected" | "all") => {
    if (scope === "selected" || scope === "all") {
      commit((prev) => applyPaletteToExistingPoles(prev, palette, scope, selected));
      toast.success(scope === "all" ? "Applied template to all poles in route" : "Applied template to selected poles");
    }
    setPlacing(true);
    if (viewMode === "3d") setViewMode("split");
    toast.info("Click on the 2D map to place poles · Double-click or Enter to finish");
  };

  const openTwin = () => {
    if (poles.length < 2) { toast.error("Place at least two poles first"); return; }
    const d = toDesign(poles, settings, proj);
    sessionStorage.setItem(PENDING_PROJECT_KEY, JSON.stringify(buildLocalProjectFile({ poles: d.poles, spans: d.spans }, "Smart Corridor")));
    navigate({ to: "/pole-designer" });
  };

  const sel = poles.filter((p) => selected.has(p.id));
  const first = sel[0];
  const cursorProj = cursor ? proj.latLngToProjected(cursor.lat, cursor.lng) : null;

  return (
    <div className="flex flex-col h-[calc(100vh-4rem)] min-h-0 overflow-x-hidden">
      <div className="flex flex-1 min-h-0 flex-col lg:flex-row overflow-hidden">
        <AttributePalette
          open={paletteOpen}
          palette={palette}
          hasExistingPoles={poles.length > 0}
          selectedCount={selected.size}
          onChange={setPalette}
          onApplyAndStart={handleApplyPalette}
          onClose={() => setPaletteOpen(false)}
        />

        <div className="relative flex-1 min-w-0 min-h-[320px] flex flex-col">
          <div className="flex-1 min-h-0 flex">
            {viewMode !== "3d" && (
              <div className={cn("relative min-w-0 h-full", viewMode === "split" ? "w-1/2 border-r border-border" : "w-full")}>
                <CorridorMap
                  poles={poles}
                  spans={mapSpans}
                  poleStatus={poleStatus}
                  selected={selected}
                  placing={placing}
                  snapping={snapping}
                  proj={proj}
                  onAdd={addPole}
                  onFinishRoute={() => { setPlacing(false); toast.info("Finished pole route placement"); }}
                  onMove={movePole}
                  onSelect={select}
                  onElevations={(u) => setPoles((prev) => prev.map((p) => { const x = u.find(v => v.id === p.id && v.lat === p.lat && v.lng === p.lng); return x && p.groundElev_ft == null ? { ...p, groundElev_ft: x.elev, elevationSource: "Google Elevation — preliminary", elevationDatum: "Provider datum unverified" } : p; }))}
                  onCursorMove={(lat, lng, snap) => setCursor({ lat, lng, snap })}
                />
              </div>
            )}
            {viewMode !== "2d" && (
              <div className={cn("relative min-w-0 h-full", viewMode === "split" ? "w-1/2" : "w-full")}>
                <Suspense fallback={<div className="h-full grid place-items-center text-xs text-muted-foreground">Loading 3D view…</div>}>
                  <CorridorScene3D
                    poles={poles}
                    spans={corridorSpans}
                    settings={settings}
                    catalogRevision={catalogRevision}
                    proj={proj}
                    selected={selected}
                    selectedEquipId={selectedEquipId}
                    onSelectPole={select}
                    onSelectEquip={selectEquip}
                  />
                </Suspense>
              </div>
            )}
          </div>

          <div className="absolute top-3 left-3 z-10 flex flex-wrap items-center gap-1 max-w-[calc(100%-1.5rem)] rounded-lg border border-border bg-card/95 p-1 shadow-lg backdrop-blur">
            <Button size="sm" variant="default" onClick={handleStartRoute}><Play className="w-3.5 h-3.5" />Start Pole Route</Button>
            <Button size="sm" variant={paletteOpen ? "secondary" : "ghost"} onClick={() => setPaletteOpen((v) => !v)}>
              <SlidersHorizontal className="w-3.5 h-3.5" />Palette
            </Button>
            <Button size="sm" variant={placing ? "default" : "ghost"} onClick={() => setPlacing(true)}><MapPin className="w-3.5 h-3.5" />Place</Button>
            <Button size="sm" variant={!placing ? "default" : "ghost"} onClick={() => setPlacing(false)}><MousePointer2 className="w-3.5 h-3.5" />Select</Button>
            <Button size="sm" variant={snapping ? "secondary" : "ghost"} onClick={() => setSnapping((s) => !s)} title="Toggle snapping to poles and spans">
              <Magnet className="w-3.5 h-3.5" />Snap
            </Button>
            <Button size="sm" variant="ghost" onClick={undo} disabled={!history.length} title="Undo (Ctrl+Z)" aria-label="Undo"><Undo2 className="w-3.5 h-3.5" /></Button>
            <Button size="sm" variant="ghost" onClick={removeSelected} disabled={!selected.size} title="Delete selected" aria-label="Delete"><Trash2 className="w-3.5 h-3.5" /></Button>
            <div className="h-5 w-px bg-border mx-0.5 hidden sm:block" />
            <Button size="sm" variant={viewMode === "2d" ? "secondary" : "ghost"} onClick={() => setViewMode("2d")} title="2D Map"><MapIcon className="w-3.5 h-3.5" />2D</Button>
            <Button size="sm" variant={viewMode === "split" ? "secondary" : "ghost"} onClick={() => setViewMode("split")} title="Split 2D & 3D"><Columns2 className="w-3.5 h-3.5" />Split</Button>
            <Button size="sm" variant={viewMode === "3d" ? "secondary" : "ghost"} onClick={() => setViewMode("3d")} title="3D View"><Boxes className="w-3.5 h-3.5" />3D</Button>
            <Button size="sm" variant="outline" onClick={openTwin} title="Hand off to Pole Designer">Open Twin</Button>
          </div>

          <div className="absolute bottom-3 left-3 z-10 flex flex-wrap gap-1 rounded-lg border border-border bg-card/95 p-1 shadow-lg">
            {SIM_CASES.map((c) => (
              <button key={c.id} onClick={() => setSim(c.id)} title={c.detail}
                className={cn("px-2.5 py-1 rounded-md text-xs font-medium", sim === c.id ? "bg-primary text-primary-foreground" : "hover:bg-muted")}>{c.label}</button>
            ))}
          </div>
        </div>

        <aside className="w-full lg:w-[370px] shrink-0 border-t lg:border-t-0 lg:border-l border-border bg-card overflow-y-auto max-h-[45vh] lg:max-h-none">
          <div className="p-3 border-b border-border">
            <div className="flex items-center justify-between">
              <div className="text-[10px] uppercase tracking-widest text-muted-foreground">Smart Corridor</div>
              <button type="button" onClick={() => setCrsDialogOpen(true)}
                className="inline-flex items-center gap-1 text-[11px] text-primary hover:underline">
                <Globe className="w-3 h-3" />{proj.crs.id}
              </button>
            </div>
            <div className="flex items-baseline justify-between mt-1">
              <div className="text-base font-semibold">{poles.length} poles · {(result.length_ft / 5280).toFixed(2)} mi</div>
              <span className={cn("px-2 py-0.5 rounded text-xs font-bold uppercase", badge[result.status])}>{poles.length < 2 ? "—" : result.status}</span>
            </div>
            <label className="mt-2 block text-xs text-muted-foreground">Combined grid / ground factor
              <input aria-label="Combined grid / ground factor" className="ml-2 w-24 rounded border border-border bg-background px-1 tabular-nums" type="number" step="0.000001" min="0.000001" value={combinedFactor ?? ""} placeholder={proj.combinedFactor.toFixed(7)} onChange={e => { if (!e.target.value) { setCombinedFactor(undefined); return; } const f = Number(e.target.value); if (Number.isFinite(f) && f > 0) setCombinedFactor(f); }} />
            </label>
            <div className="text-[10px] text-muted-foreground">{combinedFactor == null ? "Projection point scale · elevation factor not calibrated" : "Entered survey combined factor"}</div>
            <div className="grid grid-cols-4 gap-1 mt-2 text-center text-xs">
              {(["pass", "warn", "fail", "review"] as Status[]).map((s) => (
                <div key={s} className={cn("rounded py-1", badge[s])}><div className="text-sm font-bold tabular-nums">{result.counts[s]}</div>{s}</div>
              ))}
            </div>
          </div>

          <section className="p-3 border-b border-border space-y-2">
            <div className="flex items-center justify-between">
              <div className="font-medium text-sm">Pole Unit Properties {sel.length > 1 ? `(${sel.length} selected)` : ""}</div>
              {poles.length > 0 && (
                <Button size="sm" variant="ghost" className="h-6 px-2 text-xs" onClick={() => setSelected(new Set(poles.map((p) => p.id)))}>
                  <Wand2 className="w-3 h-3" />All
                </Button>
              )}
            </div>
            {first ? (
              <>
                <PoleUnitTree
                  pole={first}
                  spans={corridorSpans}
                  poles={poles}
                  proj={proj}
                  selectedEquipId={selectedEquipId}
                  onSelectEquip={setSelectedEquipId}
                  onUpdatePole={updatePole}
                  onMoveByCoords={movePole}
                  onOpenCrsDialog={() => setCrsDialogOpen(true)}
                />
                <div className="flex gap-1.5 pt-1">
                  <Button size="sm" variant="outline" className="h-7 text-xs" onClick={() => bulk({ rotationOffset_deg: ((first.rotationOffset_deg + 15) % 360) })}>
                    <RotateCw className="w-3.5 h-3.5" />Rotate +15° ({first.rotationOffset_deg}°)
                  </Button>
                </div>
              </>
            ) : (
              <p className="text-xs text-muted-foreground">Click Start Pole Route to configure attributes and place poles, or click any pole in 2D or 3D to inspect its full unit tree.</p>
            )}
          </section>

          <section className="p-3 border-b border-border text-xs space-y-2">
            <div className="font-medium text-sm">Terrain</div>
            <WebTerrainControl poles={terrainDesign.poles} spans={terrainDesign.spans} />
            <div className="text-muted-foreground">{pc.terrain ? `${pc.settings.crs} · ${pc.settings.verticalDatum || "Datum unknown"}` : "No surveyed terrain loaded · elevations require review"}</div>
          </section>
          <section className="p-3 border-b border-border text-xs">
            <div className="flex items-center justify-between mb-2">
              <div className="font-medium text-sm">Structures · {SIM_CASES.find((c) => c.id === sim)?.label}</div>
              <label className="flex items-center gap-1 text-[11px] text-muted-foreground">
                <input type="checkbox" checked={autoFrame} onChange={(e) => setAutoFrame(e.target.checked)} />Auto-frame
              </label>
            </div>
            {autoFrame && <div className="mb-2 text-warning">Catalog angle ranges required; units remain unchanged when limits are unavailable.</div>}
            <table className="w-full tabular-nums">
              <thead className="text-muted-foreground"><tr><th className="text-left">Pole</th><th>Spec</th><th>Angle</th><th>Use %</th><th /></tr></thead>
              <tbody>
                {result.poles.map((r, i) => { const p = poles[i]!; return (
                  <tr key={r.id} className={cn("border-t border-border cursor-pointer", selected.has(r.id) && "bg-primary/10")} onClick={() => select(r.id, false)} title={r.notes.join("; ")}>
                    <td className="py-1 font-medium">{p.label}</td>
                    <td className="text-center">{p.height_ft}ft/{p.poleClass}</td>
                    <td className="text-center">{f1(r.deflection_deg)}°</td>
                    <td className="text-center">{f1(r.usage_pct)}</td>
                    <td><span className={cn("px-1.5 rounded uppercase font-bold", badge[r.status])}>{r.status}</span></td>
                  </tr>); })}
              </tbody>
            </table>
          </section>

          <section className="p-3 text-xs">
            <div className="font-medium text-sm mb-2">Spans · 3D length, sag &amp; validation</div>
            {corridorSpans.map((s) => {
              const fromLbl = poles.find((x) => x.id === s.fromPoleId)?.label ?? s.fromPoleId;
              const toLbl = poles.find((x) => x.id === s.toPoleId)?.label ?? s.toPoleId;
              return (
                <div key={s.id} className="border border-border rounded mb-2 p-2 space-y-1">
                  <div className="flex justify-between font-medium">
                    <span>{fromLbl} → {toLbl} · {f1(s.length3D_ft)} ft</span>
                    <span className={cn("px-1.5 rounded uppercase font-bold", badge[s.status])}>{s.status}</span>
                  </div>
                  {s.note && <div className="text-muted-foreground">{s.note}</div>}
                  {s.warnings.map((w, wi) => (
                    <div key={wi} className="flex items-start gap-1 text-warning">
                      <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" /><span>{w}</span>
                    </div>
                  ))}
                  <table className="w-full mt-1 tabular-nums">
                    <thead className="text-muted-foreground"><tr><th className="text-left">Φ</th><th>Sag</th><th>Tension</th><th>Swing</th><th>Clr / Req</th></tr></thead>
                    <tbody>{s.links.map((w) => (
                      <tr key={w.id} className={cn(w.status === "fail" && "text-destructive", w.status === "warn" && "text-warning")}>
                        <td>{w.phase}</td><td className="text-center">{f1(w.sag_ft)}</td><td className="text-center">{Math.round(w.tension_lb)}</td>
                        <td className="text-center">{f1(w.swing_deg)}°</td><td className="text-center">{f1(w.clearance_ft)} / {f1(w.required_ft)}</td>
                      </tr>))}</tbody>
                  </table>
                </div>
              );
            })}
            {!corridorSpans.length && <p className="text-muted-foreground">Click Start Pole Route to open the Attribute Palette, then click on the 2D map to place poles and generate spans.</p>}
          </section>
        </aside>
      </div>

      <footer className="h-7 shrink-0 border-t border-border bg-muted/40 px-3 flex items-center justify-between gap-4 text-[11px] text-muted-foreground tabular-nums overflow-x-auto">
        <div className="flex items-center gap-3 shrink-0">
          <span>Latitude: <strong className="text-foreground">{formatLatLng(cursor?.lat)}</strong></span>
          <span>Longitude: <strong className="text-foreground">{formatLatLng(cursor?.lng)}</strong></span>
          <span>Easting: <strong className="text-foreground">{formatProjected(cursorProj?.easting)}</strong> {proj.unitLabel}</span>
          <span>Northing: <strong className="text-foreground">{formatProjected(cursorProj?.northing)}</strong> {proj.unitLabel}</span>
        </div>
        <div className="flex items-center gap-3 shrink-0">
          {cursor?.snap && <span className="text-primary font-medium">{cursor.snap}</span>}
          <span>CRS: <strong className="text-foreground">{proj.crs.id}</strong> ({proj.crs.name}) · {proj.verticalDatum}</span>
        </div>
      </footer>

      <CoordinateSystemDialog
        open={crsDialogOpen}
        initialCrs={projectCrs}
        projectCrsId={projectCrs.id}
        onClose={() => setCrsDialogOpen(false)}
        onConfirm={(nextCrs) => {
          let nextProj;
          try { nextProj = createCorridorProjection(nextCrs, originLatLng, "Local", combinedFactor); for (const p of poles) nextProj.latLngToProjected(p.lat, p.lng); }
          catch (error) { toast.error(error instanceof Error ? error.message : "CRS could not be applied"); return; }
          setProjectCrs(nextCrs);
          setCrsCustomChosen(true);
          saveProjectCrsConfig(nextCrs);
          setPoles((prev) => prev.map((p) => {
            const en = nextProj.latLngToProjected(p.lat, p.lng);
            return { ...p, easting: en.easting, northing: en.northing, crsId: nextProj.crs.id };
          }));
          setCrsDialogOpen(false);
          toast.success(`Project CRS updated to ${nextCrs.id}`);
        }}
      />
    </div>
  );
}
