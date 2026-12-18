// Integrated, editable Plan & Profile view in the existing pole-designer workspace.
// Geometry comes from the current project; configuration is presentation state only.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { jsPDF } from "jspdf";
import { LegendGlyph, Sheet, type AnnoKind, type SheetHandle } from "@/components/plan-profile/Sheet";
import {
  conductorSeries, groundSeries, LAYER_LIST, latLngToWorld, measurementGeometry, worldToLatLng,
  type ClearancePick, type LayerId, type Measurement, type SheetData,
} from "@/lib/plan-profile/model";
import { DEFAULT_UNIT_FORMAT, formatLength, UNIT_SYSTEM_LABEL, type UnitFormat, type UnitSystem } from "@/lib/units";
import { sheetFromDesign, type SavedDesign } from "@/lib/plan-profile/from-design";
import { profileRoutes } from "@/lib/plan-profile/routes";
import {
  applySheetPreset, DEFAULT_CONFIG, detectSheetPreset, LEGEND_SYMBOLS, loadConfig, newLegendItem, saveConfig, SCALE_OPTIONS,
  SHEET_PRESETS, TEXT_FONTS, type DrawingConfig, type LegendItem, type LegendSymbol, type SheetPresetId, type TextStyle,
} from "@/lib/plan-profile/config";
import { fetchStaticMap, type StaticMapBBox } from "@/lib/staticmap.functions";
import { useHistory } from "@/lib/design-history";
import { AUTO_KIND_LABEL, computeAutoClearances, summarize, type AutoClearanceKind, type LineClass } from "@/lib/plan-profile/clearances";
import { computeCrossingClearances } from "@/lib/plan-profile/crossings";
import { CrossingClearancePanel } from "@/components/plan-profile/CrossingClearancePanel";
import { ProfileAlignmentPicker } from "@/components/plan-profile/ProfileAlignmentPicker";
import { Button } from "@/components/ui/button";
import { GitCompareArrows } from "lucide-react";
import { ESCAPE_PRIORITY, useEscapeHandler } from "@/lib/escape-command";
import { usePointCloud } from "@/lib/pointcloud/store";
import { withTerrainProfiles } from "@/lib/plan-profile/terrain-profile";
import type { analyzeSpans } from "@/lib/pointcloud/clearance";

const allOn = Object.fromEntries(LAYER_LIST.map((layer) => [layer.id, true])) as Record<LayerId, boolean>;
type Section = "plan" | "profile" | "drawing" | "text" | "legend";

interface Props {
  terrainAnalysis?: ReturnType<typeof analyzeSpans> | null;
  poles: SavedDesign["poles"];
  spans: SavedDesign["spans"];
  planFeatures: SavedDesign["planFeatures"];
  projectId?: string | null;
  projectName?: string;
  selectedPoleId?: string | null;
  onSelectPole?(poleId: string | null): void;
  onRenamePole?(poleId: string, label: string): void;
}

export function PlanProfileView({ poles, spans, planFeatures, projectId, projectName, selectedPoleId, onSelectPole, onRenamePole, terrainAnalysis }: Props) {
  const terrainState = usePointCloud();
  const projectKey = projectId || projectName?.trim() || "scratch";
  const [config, setConfig] = useState<DrawingConfig>(() => loadConfig(projectKey));
  const pageWidth = Math.max(900, config.page.w), pageHeight = Math.max(650, config.page.h);
  const planAspect = Math.max(420, pageWidth - 194) / Math.max(180, Math.min(config.plan.h, pageHeight - 300));
  const routes = useMemo(() => profileRoutes(poles ?? [], spans ?? []), [poles, spans]);
  const [routeChoice, setRouteChoice] = useState<{ project: string; id: string } | null>(null);
  const recordedStations = Boolean(poles?.length && poles.every(p => {
    const station = p.attributes?.["station_ft"];
    return station != null && station !== "" && Number.isFinite(Number(station));
  }));
  const explicitRoute = routeChoice?.project === projectKey ? routeChoice.id : null;
  const activeId = explicitRoute === "all-alignments" || (explicitRoute === null && routes.length > 1)
    ? "all-alignments" : explicitRoute === "" ? "" : routes.find(r => r.id === explicitRoute)?.id
      ?? (recordedStations ? "" : routes.find(r => !r.issue)?.id ?? routes[0]?.id ?? "");
  const derived = useMemo(() => {
    const sheet = sheetFromDesign({ poles, spans, planFeatures }, projectName, planAspect, activeId);
    return sheet && terrainState.terrain ? withTerrainProfiles(sheet, terrainAnalysis?.spans ?? [], terrainState.settings) : sheet;
  }, [poles, spans, planFeatures, projectName, planAspect, activeId, terrainState.terrain, terrainState.settings, terrainAnalysis]);
  const [data, setData] = useState<SheetData | null>(derived);
  const [configKey, setConfigKey] = useState(projectKey);
  const [layers, setLayers] = useState<Record<LayerId, boolean>>(allOn);
  const [background, setBackground] = useState<{ dataUrl: string; covered: StaticMapBBox } | null>(null);
  const [mapError, setMapError] = useState<string | null>(null);
  const [mapProvider, setMapProvider] = useState<"google" | "esri">("google");
  const [clearanceMode, setClearanceMode] = useState(false);
  const [pending, setPending] = useState<ClearancePick | null>(null);
  const [measurements, setMeasurements] = useState<Measurement[]>([]);
  const [selectedMeasurement, setSelectedMeasurement] = useState<string | null>(null);
  const [unitFormat, setUnitFormat] = useState<UnitFormat>(DEFAULT_UNIT_FORMAT);
  const [showLayers, setShowLayers] = useState(false);
  const [showSettings, setShowSettings] = useState(true);
  const [open, setOpen] = useState<Record<Section, boolean>>({ plan: true, profile: false, drawing: false, text: true, legend: true });
  const [selectedTextKey, setSelectedTextKey] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const sheetRef = useRef<SheetHandle>(null);
  const configRef = useRef(config);
  configRef.current = config;
  const mapFn = useServerFn(fetchStaticMap);

  useEscapeHandler(ESCAPE_PRIORITY.TOOL_STEP, () => {
    if (pending) { setPending(null); return "Cancelled clearance pick"; }
    if (clearanceMode) { setClearanceMode(false); return "Exited clearance measurement"; }
    if (showLayers) { setShowLayers(false); return true; }
    return false;
  });
  useEscapeHandler(ESCAPE_PRIORITY.SELECTION, () => {
    if (selectedMeasurement) { setSelectedMeasurement(null); return "Cleared measurement selection"; }
    if (selectedTextKey) { setSelectedTextKey(null); return "Cleared text selection"; }
    if (selectedPoleId && onSelectPole) { onSelectPole(null); return "Selection cleared"; }
    return false;
  });

  useEffect(() => setData(derived), [derived]);
  const history = useHistory(config, setConfig);
  // `useHistory` returns a fresh object each render, so it must never be an
  // effect dependency — read it through a ref to restore config exactly once
  // per project instead of on every render.
  const historyRef = useRef(history);
  historyRef.current = history;
  useEffect(() => {
    const restored = loadConfig(projectKey);
    setConfig(restored);
    setConfigKey(projectKey);
    historyRef.current.reset(restored);
  }, [projectKey]);
  useEffect(() => {
    if (configKey === projectKey) saveConfig(projectKey, config);
  }, [config, configKey, projectKey]);

  // Background basemap: request exactly the geographic window the plan frame
  // covers, so the image registers with the project geometry at any scale.
  useEffect(() => {
    const geo = data?.geo;
    if (!config.plan.mapOn) { setBackground(null); setMapError(null); return; }
    if (!geo) {
      setBackground(null);
      setMapError(null);
      return;
    }
    let cancelled = false;
    setMapError(null);
    // Invert the normalised plan mapping to get the frame's world extent.
    const inv = (min: number, size: number, p: number) => min + ((p - geo.pad) / (1 - 2 * geo.pad)) * size;
    const x0 = inv(geo.minX, geo.width, 0), x1 = inv(geo.minX, geo.width, 1);
    const z0 = inv(geo.minZ, geo.height, 0), z1 = inv(geo.minZ, geo.height, 1);
    const nw = worldToLatLng(geo, x0, z0), se = worldToLatLng(geo, x1, z1);
    const bbox = {
      west: Math.min(nw.lng, se.lng), east: Math.max(nw.lng, se.lng),
      south: Math.min(nw.lat, se.lat), north: Math.max(nw.lat, se.lat),
    };
    const aspect = Math.max(0.2, Math.min(5, (x1 - x0) === 0 ? 1 : Math.abs((z1 - z0) / (x1 - x0))));
    const width = 640, height = Math.max(64, Math.min(640, Math.round(width * aspect)));
    void mapFn({ data: { bbox, width, height, mapType: config.plan.mapType, scale: 2, provider: mapProvider } })
      .then((result) => {
        if (cancelled) return;
        if (result.dataUrl && result.covered) { setBackground({ dataUrl: result.dataUrl, covered: result.covered }); setMapError(null); }
        else { setBackground(null); setMapError(result.error ?? "Background map unavailable."); }
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setBackground(null);
        setMapError(err instanceof Error ? err.message : "Background map request failed.");
      });
    return () => { cancelled = true; };
  }, [config.plan.mapOn, config.plan.mapType, data?.geo, mapFn, mapProvider]);

  const conductors = useMemo(() => (data ? conductorSeries(data) : []), [data]);
  const ground = useMemo(() => (data ? groundSeries(data) : []), [data]);
  // Session-only crossing overlay (active automatically; never written to saved sheet config).
  const [crossingsOn, setCrossingsOn] = useState(true);
  const [crossingSelected, setCrossingSelected] = useState<string | null>(null);
  const crossings = useMemo(() => crossingsOn && data ? computeCrossingClearances(data, conductors) : [], [crossingsOn, data, conductors]);
  const autoClearances = useMemo(() => {
    if (!data) return [];
    const structures = data.structures.filter(s => Number.isFinite(s.station));
    const ids = new Set(structures.map(s => s.id));
    return computeAutoClearances({ ...data, structures, alignments: data.alignments.filter(a => ids.has(a.fromId) && ids.has(a.toId)) }, conductors, ground);
  }, [data, conductors, ground]);
  const [autoOn, setAutoOn] = useState(true);
  const [autoFilter, setAutoFilter] = useState<"all" | "violations" | AutoClearanceKind>("all");
  const [classFilter, setClassFilter] = useState<"all" | LineClass>("all");
  const [autoSelected, setAutoSelected] = useState<string | null>(null);
  const shownAuto = useMemo(() => autoClearances.filter((c) =>
    (autoFilter === "all" || (autoFilter === "violations" ? c.status === "fail" || c.status === "warn" : c.kind === autoFilter))
    && (classFilter === "all" || c.lineClass === classFilter)), [autoClearances, autoFilter, classFilter]);
  const autoSummary = summarize(autoClearances);
  const handlePick = useCallback((pick: ClearancePick) => {
    setPending((current) => {
      if (!current) return pick;
      const sameTarget = current.target.kind === pick.target.kind
        && (current.target.kind !== "conductor" || pick.target.kind !== "conductor" || current.target.seriesId === pick.target.seriesId);
      if (sameTarget) return pick;
      setMeasurements((list) => [...list, {
        id: `dim-${Date.now()}-${list.length}`,
        a: current, b: pick,
        color: "#0f766e", textSize: 11, arrowSize: 4, dx: 0, dy: 0,
      }]);
      return null;
    });
  }, []);
  const patchMeasurement = useCallback((id: string, patch: Partial<Measurement>) => {
    setMeasurements((list) => list.map((m) => (m.id === id ? { ...m, ...patch } : m)));
  }, []);

  const selectedStructure = selectedPoleId && (poles ?? []).some((pole) => pole.id === selectedPoleId)
    ? selectedPoleId
    : null;
  // Annotations are presentation state: poles stay locked in Plan and Profile.
  const moveAnnotation = useCallback((kind: AnnoKind, key: string, dx: number, dy: number) => {
    setConfig((current) => {
      if (kind === "note") return { ...current, noteOffsets: { ...current.noteOffsets, [key]: { dx, dy } } };
      if (kind === "label") return { ...current, labelOffsets: { ...current.labelOffsets, [key]: { dx, dy } } };
      if (kind === "legend") return { ...current, legend: { ...current.legend, dx, dy } };
      return { ...current, freeTexts: current.freeTexts.map((t) => (t.id === key ? { ...t, x: dx, y: dy } : t)) };
    });
  }, []);
  const editAnnotation = useCallback((kind: AnnoKind, key: string, text: string) => {
    if (kind === "label" && key.startsWith("pole:") && onRenamePole) {
      if (text.trim()) onRenamePole(key.slice(5), text.trim());
      setConfig(current => { const labelText = { ...current.labelText }; delete labelText[key]; return { ...current, labelText }; });
      return;
    }
    setConfig((current) => {
      if (kind === "note") return { ...current, noteText: { ...current.noteText, [key]: text } };
      if (kind === "label") return { ...current, labelText: { ...current.labelText, [key]: text } };
      if (kind === "legend") return { ...current, legend: { ...current.legend, title: text } };
      return { ...current, freeTexts: current.freeTexts.map((t) => (t.id === key ? { ...t, text } : t)) };
    });
  }, [onRenamePole]);
  // Text styling is presentation only: it never touches project geometry.
  const patchTextStyle = useCallback((key: string, patch: Partial<TextStyle>) => {
    setConfig((current) => ({ ...current, textStyles: { ...current.textStyles, [key]: { ...current.textStyles[key], ...patch } } }));
  }, []);
  const setAnnotationText = useCallback((key: string, text: string) => {
    const [kind, ...rest] = key.split(":");
    editAnnotation(kind as AnnoKind, rest.join(":"), text);
  }, [editAnnotation]);
  const addFreeText = useCallback(() => {
    const id = `txt-${Date.now().toString(36)}`;
    setConfig((current) => ({ ...current, freeTexts: [...current.freeTexts, { id, text: "NEW TEXT", x: current.page.w / 2 - 60, y: current.page.h / 2, style: {} }] }));
    setSelectedTextKey(`free:${id}`);
  }, []);
  const patchLegend = useCallback((patch: Partial<DrawingConfig["legend"]>) => {
    setConfig((current) => ({ ...current, legend: { ...current.legend, ...patch } }));
  }, []);
  const patchLegendItem = useCallback((id: string, patch: Partial<LegendItem>) => {
    setConfig((current) => ({ ...current, legend: { ...current.legend, items: current.legend.items.map((item) => (item.id === id ? { ...item, ...patch } : item)) } }));
  }, []);
  const moveLegendItem = useCallback((id: string, dir: -1 | 1) => {
    setConfig((current) => {
      const items = [...current.legend.items];
      const i = items.findIndex((item) => item.id === id);
      const j = i + dir;
      if (i < 0 || j < 0 || j >= items.length) return current;
      [items[i], items[j]] = [items[j], items[i]];
      return { ...current, legend: { ...current.legend, items } };
    });
  }, []);
  const patchConfig = useCallback(<K extends keyof DrawingConfig>(section: K, patch: Partial<DrawingConfig[K]>) => {
    setConfig((current) => ({ ...current, [section]: { ...current[section], ...patch } }));
  }, []);

  const updateValue = (section: Section, key: string, raw: string) => {
    const value = Number(raw);
    if (!Number.isFinite(value)) return;
    if (section === "plan") {
      if (key === "northDeg") patchConfig("plan", { northDeg: ((value % 360) + 360) % 360 });
      if (key === "h") patchConfig("plan", { h: Math.max(180, value) });
      if (key === "gap") patchConfig("plan", { gap: Math.max(0, value) });
      if (key === "labelSize") patchConfig("plan", { labelSize: Math.max(7, value) });
      if (key === "mapOpacity") patchConfig("plan", { mapOpacity: Math.max(0, Math.min(1, value)) });
      return;
    }
    if (section === "profile") patchConfig("profile", { [key]: value } as Partial<DrawingConfig["profile"]>);
    if (section === "drawing") patchConfig("draw", { [key]: value } as Partial<DrawingConfig["draw"]>);
  };

  const serialize = () => {
    const svg = sheetRef.current?.svg();
    if (!svg) return null;
    const { w, h } = configRef.current.page;
    const clone = svg.cloneNode(true) as SVGSVGElement;
    // Resolve only the new overlay's theme tokens for standalone SVG/PDF output.
    const crossingNodes = svg.querySelectorAll('[data-layer^="crossing-clearance"] *');
    const clonedCrossingNodes = clone.querySelectorAll('[data-layer^="crossing-clearance"] *');
    crossingNodes.forEach((node, index) => {
      const target = clonedCrossingNodes[index];
      if (!target) return;
      const computed = getComputedStyle(node);
      for (const attr of ["fill", "stroke"] as const) {
        if (node.getAttribute(attr)?.includes("var(")) target.setAttribute(attr, computed.getPropertyValue(attr));
      }
    });
    clone.querySelector("g")?.setAttribute("transform", "translate(0 0) scale(1)");
    clone.setAttribute("width", String(w));
    clone.setAttribute("height", String(h));
    clone.setAttribute("xmlns", "http://www.w3.org/2000/svg");
    return new XMLSerializer().serializeToString(clone);
  };

  const rasterize = async (scale = 3): Promise<HTMLCanvasElement | null> => {
    const source = serialize();
    if (!source) return null;
    const { w, h } = configRef.current.page;
    const url = URL.createObjectURL(new Blob([source], { type: "image/svg+xml;charset=utf-8" }));
    try {
      const image = new Image();
      await new Promise<void>((resolve, reject) => {
        image.onload = () => resolve();
        image.onerror = () => reject(new Error("svg load"));
        image.src = url;
      });
      const canvas = document.createElement("canvas");
      canvas.width = w * scale;
      canvas.height = h * scale;
      const context = canvas.getContext("2d");
      if (!context) return null;
      context.fillStyle = "#ffffff";
      context.fillRect(0, 0, canvas.width, canvas.height);
      context.drawImage(image, 0, 0, canvas.width, canvas.height);
      return canvas;
    } finally {
      URL.revokeObjectURL(url);
    }
  };

  const waitFrames = () => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));

  const exportPdf = async (presetId?: SheetPresetId) => {
    if (!data) return;
    setBusy(true);
    try {
      if (presetId && detectSheetPreset(configRef.current.page) !== presetId) {
        setConfig((current) => applySheetPreset(current, presetId));
        await waitFrames();
      }
      const { w, h } = configRef.current.page;
      const doc = new jsPDF({ unit: "pt", orientation: "landscape", format: [w, h] });
      try {
        const { svg2pdf } = await import("svg2pdf.js");
        const holder = document.createElement("div");
        holder.style.cssText = "position:fixed;left:-10000px;top:0";
        holder.innerHTML = serialize() ?? "";
        document.body.appendChild(holder);
        const node = holder.firstElementChild;
        if (!node) throw new Error("sheet unavailable");
        await svg2pdf(node as SVGSVGElement, doc, { x: 0, y: 0, width: w, height: h });
        document.body.removeChild(holder);
      } catch {
        const canvas = await rasterize(3);
        if (canvas) doc.addImage(canvas.toDataURL("image/jpeg", 0.95), "JPEG", 0, 0, w, h);
      }
      const filename = (data.title.project || "current-project").toLowerCase().replace(/[^a-z0-9]+/g, "-");
      const suffix = presetId ? `-${presetId}` : "";
      doc.save(`${filename}-plan-profile${suffix}.pdf`);
    } finally {
      setBusy(false);
    }
  };
  const exportPng = async () => {
    const canvas = await rasterize(2.5);
    if (!canvas) return;
    const link = document.createElement("a");
    link.href = canvas.toDataURL("image/png");
    link.download = `plan-profile-${Date.now()}.png`;
    link.click();
  };

  if (!data) return <div className="absolute inset-0 flex items-center justify-center p-6 text-center text-xs text-muted-foreground">No pole coordinates available. Set pole positions in the designer to display the plan.</div>;

  const btn = "border border-border bg-surface px-2 py-1 text-[11px] hover:bg-accent disabled:opacity-50";
  const field = (label: string, value: string | number, onChange: (value: string) => void) => (
    <label className="flex items-center justify-between gap-2 py-1"><span>{label}</span><input className="w-20 border border-border bg-background px-1.5 py-1 text-right text-[11px]" type="number" value={value} onChange={(event) => onChange(event.target.value)} /></label>
  );
  const section = (key: Section, title: string, children: React.ReactNode) => (
    <div className="border-b border-border px-3 py-2">
      <button className="flex w-full items-center justify-between text-left text-[11px] font-semibold uppercase tracking-wide" onClick={() => setOpen((current) => ({ ...current, [key]: !current[key] }))}>{title}<span>{open[key] ? "−" : "+"}</span></button>
      {open[key] && <div className="mt-2 space-y-1 text-[11px] text-muted-foreground">{children}</div>}
    </div>
  );
  const select = (label: string, value: string | number, options: Array<[string, string | number]>, onChange: (value: string) => void) => (
    <label className="flex items-center justify-between gap-2 py-1"><span>{label}</span><select className="w-28 border border-border bg-background px-1 py-1 text-[11px]" value={value} onChange={(event) => onChange(event.target.value)}>{options.map(([optionLabel, optionValue]) => <option key={String(optionValue)} value={optionValue}>{optionLabel}</option>)}</select></label>
  );

  const planSettings = <>
    <label className="flex items-center justify-between gap-2 py-1"><span>Map background</span><input type="checkbox" checked={config.plan.mapOn} onChange={(event) => patchConfig("plan", { mapOn: event.target.checked })} /></label>
    {config.plan.mapOn && !data.geo && <div className="pb-1 text-[10px] text-muted-foreground">Add GPS coordinates to poles to display aerial satellite imagery.</div>}
    {select("Map type", config.plan.mapType, [["Roadmap", "roadmap"], ["Satellite", "satellite"], ["Hybrid", "hybrid"], ["Terrain", "terrain"]], (value) => patchConfig("plan", { mapType: value as DrawingConfig["plan"]["mapType"] }))}
    {field("Map opacity", config.plan.mapOpacity, (value) => updateValue("plan", "mapOpacity", value))}
    {field("Plan height", config.plan.h, (value) => updateValue("plan", "h", value))}
    {field("Plan/profile gap", config.plan.gap, (value) => updateValue("plan", "gap", value))}
    <label className="flex items-center justify-between gap-2 py-1">
      <span>North rotation</span>
      <span className="flex items-center gap-2">
        <input
          type="range"
          min={0}
          max={359}
          step={1}
          className="w-28 accent-primary"
          value={config.plan.northDeg % 360}
          onChange={(event) => patchConfig("plan", { northDeg: Number(event.target.value) })}
        />
        <input
          type="number"
          className="w-14 border border-border bg-background px-1 py-1 text-right text-[11px]"
          value={Math.round(config.plan.northDeg % 360)}
          onChange={(event) => updateValue("plan", "northDeg", event.target.value)}
        />
        <span>°</span>
      </span>
    </label>
    {field("Plan label size", config.plan.labelSize, (value) => updateValue("plan", "labelSize", value))}
    {select("Plan scale", config.plan.scale, SCALE_OPTIONS.map((value) => [value ? `1:${value}` : "Fit to data", value]), (value) => patchConfig("plan", { scale: Number(value) }))}
  </>;
  const profileSettings = <>
    {field("H scale (1:N)", config.profile.hScale, (value) => updateValue("profile", "hScale", value))}
    {field("V scale (1:N)", config.profile.vScale, (value) => updateValue("profile", "vScale", value))}
    <label className="flex items-center justify-between gap-2 py-1"><span>Auto range</span><input type="checkbox" checked={config.profile.autoRange} onChange={(event) => patchConfig("profile", { autoRange: event.target.checked })} /></label>
    {!config.profile.autoRange && <>{field("Station start", config.profile.stStart, (value) => updateValue("profile", "stStart", value))}{field("Station end", config.profile.stEnd, (value) => updateValue("profile", "stEnd", value))}{field("Elevation min", config.profile.elMin, (value) => updateValue("profile", "elMin", value))}{field("Elevation max", config.profile.elMax, (value) => updateValue("profile", "elMax", value))}</>}
    {field("Station interval", config.profile.stStep, (value) => updateValue("profile", "stStep", value))}
    {field("Elevation interval", config.profile.elStep, (value) => updateValue("profile", "elStep", value))}
    {field("Station decimals", config.profile.stDecimals, (value) => updateValue("profile", "stDecimals", value))}
    {field("Elevation decimals", config.profile.elDecimals, (value) => updateValue("profile", "elDecimals", value))}
    {select("Station format", config.profile.stFormat, [["0.00", "plain"], ["0+000", "chainage"]], (value) => patchConfig("profile", { stFormat: value as DrawingConfig["profile"]["stFormat"] }))}
    {field("Profile height", config.profile.h, (value) => updateValue("profile", "h", value))}
    {select("Elevation labels", config.profile.labelSide, [["Both sides", "both"], ["Left only", "left"], ["Right only", "right"]], (value) => patchConfig("profile", { labelSide: value as DrawingConfig["profile"]["labelSide"] }))}
  </>;
  const activePresetId = detectSheetPreset(config.page) ?? "standard";
  const drawingSettings = <>
    {select("Sheet template", activePresetId, Object.values(SHEET_PRESETS).map((preset) => [preset.label, preset.id]), (value) => setConfig((current) => applySheetPreset(current, value as SheetPresetId)))}
    {field("Margin", config.page.margin, (value) => setConfig((current) => ({ ...current, page: { ...current.page, margin: Math.max(0, Number(value) || 0) } })))}
    {field("Text size", config.draw.textSize, (value) => updateValue("drawing", "textSize", value))}
    {field("Annotation size", config.draw.annotationSize, (value) => updateValue("drawing", "annotationSize", value))}
    {field("Line thickness", config.draw.lineWidth, (value) => updateValue("drawing", "lineWidth", value))}
    <label className="flex items-center justify-between gap-2 py-1"><span>Grid visible</span><input type="checkbox" checked={config.draw.grid} onChange={(event) => patchConfig("draw", { grid: event.target.checked })} /></label>
  </>;

  const textKind = (selectedTextKey?.split(":")[0] ?? null) as AnnoKind | null;
  const textId = selectedTextKey ? selectedTextKey.split(":").slice(1).join(":") : "";
  const textStyle: TextStyle = (selectedTextKey && config.textStyles[selectedTextKey]) || {};
  const currentText = !selectedTextKey ? ""
    : textKind === "free" ? (config.freeTexts.find((t) => t.id === textId)?.text ?? "")
    : textKind === "note" ? (config.noteText[textId] ?? "")
    : textKind === "legend" ? config.legend.title
    : (config.labelText[textId] ?? "");
  const clearTextOverride = () => {
    if (!selectedTextKey) return;
    setConfig((current) => {
      const styles = { ...current.textStyles }; delete styles[selectedTextKey];
      if (textKind === "free") return { ...current, textStyles: styles, freeTexts: current.freeTexts.filter((t) => t.id !== textId) };
      if (textKind === "note") { const noteText = { ...current.noteText }; delete noteText[textId]; return { ...current, textStyles: styles, noteText }; }
      if (textKind === "label") { const labelText = { ...current.labelText }; delete labelText[textId]; return { ...current, textStyles: styles, labelText }; }
      return { ...current, textStyles: styles };
    });
    setSelectedTextKey(null);
  };
  const textSettings = <>
    <div className="flex gap-1 pb-1"><button className={btn} onClick={addFreeText}>Add Text</button><button className={btn} disabled={!selectedTextKey} onClick={clearTextOverride}>{textKind === "free" ? "Delete Text" : "Reset Text"}</button></div>
    {!selectedTextKey && <div className="py-1">Click any label, callout or legend on the sheet to edit it. Double-click edits in place.</div>}
    {selectedTextKey && <>
      <div className="pb-1 font-semibold text-foreground">{textKind === "free" ? "Free text" : textKind === "note" ? `Callout ${textId}` : textKind === "legend" ? "Legend title" : `Label ${textId}`}</div>
      <textarea className="w-full border border-border bg-background px-1.5 py-1 text-[11px]" rows={3} value={currentText} placeholder="Default text" onChange={(event) => setAnnotationText(selectedTextKey, event.target.value)} />
      {select("Font", textStyle.family ?? TEXT_FONTS[0], TEXT_FONTS.map((f) => [f.split(",")[0].replace(/'/g, ""), f]), (value) => patchTextStyle(selectedTextKey, { family: value }))}
      {field("Font size", textStyle.size ?? config.draw.annotationSize, (value) => patchTextStyle(selectedTextKey, { size: Math.max(4, Number(value) || 4) }))}
      {select("Weight", textStyle.weight ?? 400, [["Regular", 400], ["Medium", 500], ["Semibold", 600], ["Bold", 700]], (value) => patchTextStyle(selectedTextKey, { weight: Number(value) }))}
      {select("Align", textStyle.align ?? "left", [["Left", "left"], ["Center", "center"], ["Right", "right"]], (value) => patchTextStyle(selectedTextKey, { align: value as TextStyle["align"] }))}
      <label className="flex items-center justify-between gap-2 py-1"><span>Colour</span><input type="color" value={textStyle.color ?? "#111111"} onChange={(event) => patchTextStyle(selectedTextKey, { color: event.target.value })} /></label>
      <div className="text-[10px]">Drag the text on the sheet to reposition it.</div>
    </>}
  </>;
  const legendSettings = <>
    <label className="flex items-center justify-between gap-2 py-1"><span>Show legend</span><input type="checkbox" checked={config.legend.visible} onChange={(event) => patchLegend({ visible: event.target.checked })} /></label>
    <label className="flex items-center justify-between gap-2 py-1"><span>Title</span><input className="w-32 border border-border bg-background px-1 py-1 text-[11px]" value={config.legend.title} onChange={(event) => patchLegend({ title: event.target.value })} /></label>
    {field("Legend text size", config.legend.textSize, (value) => patchLegend({ textSize: Math.max(5, Number(value) || 5) }))}
    <div className="flex gap-1 py-1"><button className={btn} onClick={() => setConfig((current) => ({ ...current, legend: { ...current.legend, items: [...current.legend.items, newLegendItem(current.legend.items.length)] } }))}>Add Item</button><button className={btn} onClick={() => patchLegend({ dx: 0, dy: 0 })}>Reset Position</button></div>
    {config.legend.items.map((item, index) => <div key={item.id} className="mt-1 space-y-1 border-t border-border pt-1">
      <div className="flex items-center gap-1">
        <svg width={54} height={16} className="shrink-0"><LegendGlyph item={{ ...item, size: Math.min(item.size, 44) }} x={2} y={8} /></svg>
        <input className="w-full border border-border bg-background px-1 py-1 text-[11px]" value={item.label} onChange={(event) => patchLegendItem(item.id, { label: event.target.value })} />
      </div>
      <div className="flex items-center gap-1">
        <select className="w-24 border border-border bg-background px-1 py-1 text-[11px]" value={item.symbol} onChange={(event) => patchLegendItem(item.id, { symbol: event.target.value as LegendSymbol })}>{LEGEND_SYMBOLS.map((symbol) => <option key={symbol} value={symbol}>{symbol.replace("-", " ")}</option>)}</select>
        <input type="color" value={item.color} onChange={(event) => patchLegendItem(item.id, { color: event.target.value })} />
        <input className="w-12 border border-border bg-background px-1 py-1 text-right text-[11px]" type="number" title="Symbol size" value={item.size} onChange={(event) => patchLegendItem(item.id, { size: Math.max(4, Number(event.target.value) || 4) })} />
        <input className="w-12 border border-border bg-background px-1 py-1 text-right text-[11px]" type="number" step="0.2" title="Thickness" value={item.thickness} onChange={(event) => patchLegendItem(item.id, { thickness: Math.max(0.2, Number(event.target.value) || 0.2) })} />
      </div>
      <div className="flex items-center gap-1">
        <label className="flex items-center gap-1"><input type="checkbox" checked={item.dashed} onChange={(event) => patchLegendItem(item.id, { dashed: event.target.checked })} />Dashed</label>
        <button className={btn} disabled={index === 0} onClick={() => moveLegendItem(item.id, -1)}>↑</button>
        <button className={btn} disabled={index === config.legend.items.length - 1} onClick={() => moveLegendItem(item.id, 1)}>↓</button>
        <button className={btn} onClick={() => patchLegend({ items: config.legend.items.filter((entry) => entry.id !== item.id) })}>Delete</button>
      </div>
    </div>)}
  </>;

  const selected = measurements.find((m) => m.id === selectedMeasurement) ?? null;
  const clearancePanel = <div className="border-b border-border px-3 py-2 text-[11px]">
    <div className="mb-1 font-semibold uppercase tracking-wide">Clearances</div>
    {select("Units", unitFormat.system, (Object.keys(UNIT_SYSTEM_LABEL) as UnitSystem[]).map((key) => [UNIT_SYSTEM_LABEL[key], key]), (value) => setUnitFormat((f) => ({ ...f, system: value as UnitSystem })))}
    {field("Decimals", unitFormat.decimals, (value) => setUnitFormat((f) => ({ ...f, decimals: Math.max(0, Math.min(4, Number(value) || 0)) })))}
    {measurements.length === 0 && <div className="py-1 text-muted-foreground">No clearance dimensions yet.</div>}
    {measurements.map((m) => {
      const g = data ? measurementGeometry(m, conductors, ground) : null;
      return <button key={m.id} className={`flex w-full items-center justify-between gap-2 border-b border-border/60 py-1 text-left ${m.id === selectedMeasurement ? "font-semibold" : ""}`} onClick={() => setSelectedMeasurement(m.id)}>
        <span>{m.a.target.kind === "ground" ? "Ground" : "Conductor"} → {m.b.target.kind === "ground" ? "Ground" : "Conductor"}</span>
        <span>{g ? formatLength(g.value_ft, unitFormat) : "n/a"}</span>
      </button>;
    })}
    {selected && <div className="mt-2 space-y-1 border-t border-border pt-2">
      <label className="flex items-center justify-between gap-2 py-1"><span>Label</span><input className="w-28 border border-border bg-background px-1 py-1 text-[11px]" value={selected.label ?? ""} placeholder="auto" onChange={(event) => patchMeasurement(selected.id, { label: event.target.value || undefined })} /></label>
      {field("Text size", selected.textSize, (value) => patchMeasurement(selected.id, { textSize: Math.max(6, Number(value) || 6) }))}
      {field("Arrow size", selected.arrowSize, (value) => patchMeasurement(selected.id, { arrowSize: Math.max(2, Number(value) || 2) }))}
      <label className="flex items-center justify-between gap-2 py-1"><span>Colour</span><input type="color" value={selected.color} onChange={(event) => patchMeasurement(selected.id, { color: event.target.value })} /></label>
      <div className="flex gap-1"><button className={btn} onClick={() => patchMeasurement(selected.id, { dx: 0, dy: 0 })}>Reset label</button><button className={btn} onClick={() => { setMeasurements((list) => list.filter((m) => m.id !== selected.id)); setSelectedMeasurement(null); }}>Delete</button></div>
    </div>}
  </div>;

  const statusCls = { pass: "text-green-700", warn: "text-amber-600", fail: "text-red-600 font-semibold", needs_review: "text-muted-foreground" } as const;
  const autoPanel = <div className="border-b border-border px-3 py-2 text-[11px]">
    <div className="mb-1 flex items-center justify-between font-semibold uppercase tracking-wide"><span>Automatic Clearances</span><label className="flex items-center gap-1 normal-case"><input type="checkbox" checked={autoOn} onChange={(e) => setAutoOn(e.target.checked)} />Show</label></div>
    {data?.profileIssue ? <div className="text-muted-foreground">Clearances need complete profile data: {data.profileIssue}</div> : <>
      <div className="mb-1 grid grid-cols-4 gap-1 text-center">
        <div className="border border-border py-1"><div className="text-sm font-bold">{autoSummary.total}</div>Checked</div>
        <div className="border border-border py-1 text-green-700"><div className="text-sm font-bold">{autoSummary.pass}</div>Pass</div>
        <div className="border border-border py-1 text-amber-600"><div className="text-sm font-bold">{autoSummary.warn}</div>Warn</div>
        <div className="border border-border py-1 text-red-600"><div className="text-sm font-bold">{autoSummary.fail}</div>Fail</div>
      </div>
      {autoSummary.fail > 0 && <div className="mb-1 bg-destructive/10 px-1.5 py-1 text-destructive">⚠ {autoSummary.fail} clearance violation{autoSummary.fail > 1 ? "s" : ""} below NESC minimums.</div>}
      {autoSummary.review > 0 && <div className="mb-1 text-muted-foreground">{autoSummary.review} need review (missing voltage/conductor type or no codified requirement).</div>}
      {select("Show", autoFilter, [["All", "all"], ["Violations & warnings", "violations"], ...(Object.keys(AUTO_KIND_LABEL) as AutoClearanceKind[]).map((k) => [AUTO_KIND_LABEL[k], k] as [string, string])], (v) => setAutoFilter(v as typeof autoFilter))}
      {select("Line", classFilter, [["All", "all"], ["Distribution", "distribution"], ["Transmission", "transmission"], ["Unclassified", "unknown"]], (v) => setClassFilter(v as typeof classFilter))}
      {shownAuto.length === 0 && <div className="py-1 text-muted-foreground">No clearances in this filter.</div>}
      {shownAuto.map((c) => <button key={c.id} className={`block w-full border-b border-border/60 py-1 text-left ${autoSelected === c.id ? "bg-accent" : ""}`} onClick={() => setAutoSelected((v) => (v === c.id ? null : c.id))}>
        <div className="flex justify-between gap-2"><span className="truncate">{c.label}</span><span className={statusCls[c.status]}>{c.status === "needs_review" ? "REVIEW" : c.status.toUpperCase()}</span></div>
        <div className="flex justify-between gap-2 text-[10px] text-muted-foreground"><span>{AUTO_KIND_LABEL[c.kind]} · {c.lineClass}</span><span>{formatLength(c.measured_ft, unitFormat)}{c.required_ft != null ? ` / req ${formatLength(c.required_ft, unitFormat)}` : ""}</span></div>
        {autoSelected === c.id && <div className="text-[10px] text-muted-foreground">{c.rule}{c.reason ? ` — ${c.reason}` : ""}</div>}
      </button>)}
    </>}
  </div>;

  return <div className="absolute inset-0 flex min-h-0 flex-col bg-white">
    <div className="flex flex-wrap items-center gap-1 border-b border-border bg-background px-2 py-1">
      <span className="mr-1 text-[11px] font-semibold uppercase tracking-wide">Plan &amp; Profile</span>
      <button className={btn} onClick={() => sheetRef.current?.zoomIn()}>Zoom In</button><button className={btn} onClick={() => sheetRef.current?.zoomOut()}>Zoom Out</button><button className={btn} onClick={() => sheetRef.current?.fit()}>Fit</button>
      <button className={btn} onClick={() => { setShowSettings(true); setOpen((c) => ({ ...c, text: true })); addFreeText(); }}>Add Text</button><button className={btn} onClick={() => setShowSettings((value) => !value)}>Drawing Properties</button><button className={btn} onClick={() => setShowLayers((value) => !value)}>Layers</button>
      <button disabled={Boolean(data.profileIssue)} className={`${btn} ${clearanceMode ? "bg-accent font-semibold" : ""}`} onClick={() => { setClearanceMode((v) => !v); setPending(null); }}>{clearanceMode ? "Clearance Tool: ON" : "Clearance Tool"}</button>
      <Button variant={crossingsOn ? "secondary" : "outline"} size="sm" className="h-6 rounded-none px-2 text-[11px]" aria-pressed={crossingsOn} onClick={() => { setCrossingsOn(value => !value); setCrossingSelected(null); setShowSettings(true); }}><GitCompareArrows />Crossing Clearance{crossings.length > 0 ? ` (${crossings.length})` : ""}</Button>
      <button className={btn} disabled={!selectedMeasurement} onClick={() => { setMeasurements((list) => list.filter((m) => m.id !== selectedMeasurement)); setSelectedMeasurement(null); }}>Delete Dim</button>
      <button className={btn} disabled={!measurements.length} onClick={() => { setMeasurements([]); setSelectedMeasurement(null); setPending(null); }}>Clear All Dims</button>
      <button className={btn} disabled={!history.canUndo} onClick={history.undo}>Undo</button><button className={btn} disabled={!history.canRedo} onClick={history.redo}>Redo</button><button className={btn} onClick={() => setConfig(DEFAULT_CONFIG)}>Reset Settings</button>
      <div className="ml-auto flex flex-wrap items-center gap-1">
        <select
          aria-label="Sheet size template"
          className="border border-border bg-surface px-1.5 py-1 text-[11px]"
          value={activePresetId}
          onChange={(event) => setConfig((current) => applySheetPreset(current, event.target.value as SheetPresetId))}
        >
          {Object.values(SHEET_PRESETS).map((preset) => <option key={preset.id} value={preset.id}>{preset.label}</option>)}
        </select>
        <button className={btn} disabled={busy} onClick={() => exportPdf("ansi-b")}>ANSI B PDF</button>
        <button className={btn} disabled={busy} onClick={() => exportPdf("arch-d")}>ARCH D PDF</button>
        <button className={btn} onClick={exportPng}>Export PNG</button>
        <button className={btn} disabled={busy} onClick={() => exportPdf()}>{busy ? "Generating…" : "Generate PDF"}</button>
      </div>
    </div>
    {routes.length > 1 && <ProfileAlignmentPicker key={projectKey} routes={routes} activeId={activeId} recordedStations={recordedStations} data={derived} unitFormat={unitFormat} onChange={id => {
      setRouteChoice({ project: projectKey, id });
      setMeasurements([]); setPending(null); setSelectedMeasurement(null); setClearanceMode(false); setAutoSelected(null); setCrossingSelected(null); setSelectedTextKey(null);
    }} />}
    {config.plan.mapOn && mapError && <div className="flex flex-wrap items-center gap-2 border-b border-border bg-destructive/10 px-2 py-1 text-[11px] text-destructive">
      <span>{mapError}</span>
      {mapProvider === "google" && <button className={btn} onClick={() => setMapProvider("esri")}>Use ESRI basemap instead</button>}
      {mapProvider === "esri" && <button className={btn} onClick={() => setMapProvider("google")}>Retry Google</button>}
    </div>}
    {clearanceMode && !data.profileIssue && <div className="border-b border-border bg-accent/40 px-2 py-1 text-[11px]">{pending ? `First point picked on ${pending.target.kind === "ground" ? "ground" : "conductor"} at STA ${pending.st.toFixed(2)} — pick the second point.` : "Click a conductor or the ground line in the Profile View to pick the first point."}</div>}
    {showLayers && <div className="flex flex-wrap gap-x-3 gap-y-1 border-b border-border bg-background px-2 py-1 text-[11px]">{LAYER_LIST.map((layer) => <label key={layer.id} className="flex items-center gap-1"><input type="checkbox" checked={layers[layer.id]} onChange={(event) => setLayers((current) => ({ ...current, [layer.id]: event.target.checked }))} />{layer.label}</label>)}</div>}
    <div className="flex min-h-0 flex-1">
      <div className="min-h-0 min-w-0 flex-1 overflow-auto"><Sheet ref={sheetRef} data={data} config={config} layers={layers} selectedId={selectedStructure} background={background} clearanceMode={clearanceMode && !data.profileIssue} measurements={measurements} pending={pending} onPick={handlePick} selectedMeasurementId={selectedMeasurement} onSelectMeasurement={setSelectedMeasurement} onMoveMeasurementLabel={(id, dx, dy) => patchMeasurement(id, { dx, dy })} unitFormat={unitFormat} autoClearances={autoOn ? shownAuto : []} highlightClearanceId={autoSelected} onSelectClearance={(id) => { setAutoSelected(id); setShowSettings(true); }} crossings={crossings} highlightCrossingId={crossingSelected} onSelectCrossing={(id) => { setCrossingSelected(id); setShowSettings(true); }} selectedTextKey={selectedTextKey} onSelectText={setSelectedTextKey} onSelect={(id) => onSelectPole?.(id)} onMoveAnnotation={moveAnnotation} onEditAnnotation={editAnnotation} /></div>
      {showSettings && <aside className="w-64 shrink-0 overflow-y-auto border-l border-border bg-background">{crossingsOn && <CrossingClearancePanel crossings={crossings} selectedId={crossingSelected} onSelect={setCrossingSelected} unitFormat={unitFormat} hasPlanFrame={Boolean(data.planFrame ?? data.geo)} profileIssue={data.profileIssue} />}{section("plan", "Plan", planSettings)}{section("profile", "Profile", profileSettings)}{section("drawing", "Drawing", drawingSettings)}{section("text", "Text", textSettings)}{section("legend", "Legend", legendSettings)}{autoPanel}{clearancePanel}<div className="px-3 py-2 text-[10px] text-muted-foreground">Project geometry remains unchanged by drawing settings. Dragging a structure edits this sheet view; use the project editors to change the source design.</div></aside>}
    </div>
  </div>;
}
