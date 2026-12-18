// Full 2D plan-view editing workspace.
// - Pan (space/middle-drag or right-drag), zoom (wheel), fit-to-view.
// - Tools: Select/Move, Add Pole, Add Span (click 2 poles), Rotate, Delete.
// - Live-syncs with the shared poles/spans state so the 3D view mirrors edits.
// - Optional aerial underlay via a background <img> (e.g. Google Static Maps),
//   plus optional roads/buildings capture layers (GeoJSON-lite arrays).

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  MousePointer2, Plus, Cable, Trash2, RotateCw, Move, Maximize2,
  Building2, Route as RoadIcon, Ruler, Layers, Map as MapIcon, Sun, Moon,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { BasemapLayer, BASEMAP_LABELS, DEFAULT_LAYER_VISIBILITY, type BasemapProvider, type LayerVisibility } from "./BasemapLayer";
import type { PoleState, Span } from "./types";
import { ESCAPE_PRIORITY, useEscapeHandler } from "@/lib/escape-command";
import { TerrainPlanLayer } from "./TerrainPlanLayer";

export interface PlanFeature {
  id: string;
  kind: "road" | "building";
  // Polyline in ft (roads) or closed polygon in ft (buildings), relative to
  // the same layoutX/layoutZ frame poles use.
  points: { x: number; z: number }[];
  label?: string;
}

interface Props {
  poles: PoleState[];
  spans: Span[];
  activePoleId: string;
  selectedSpanId: string | null;
  crossedSpanIds?: Set<string>;
  features?: PlanFeature[];
  onFeaturesChange?: (next: PlanFeature[]) => void;
  onSelectPole: (id: string) => void;
  onSelectSpan: (id: string | null, additive?: boolean) => void;
  onMovePole: (id: string, x: number, z: number) => void;
  onRotatePole: (id: string, headingDeg: number) => void;
  onAddPole: (x: number, z: number) => void;
  onAddSpan: (fromPoleId: string, toPoleId: string) => void;
  onDeletePole: (id: string) => void;
  onDeleteSpan: (id: string) => void;
  onReassignEndpoint?: (spanId: string, which: "from" | "to", newPoleId: string) => void;
  onAutoFixCrossings?: () => void;
  // Optional geographic anchor: world (0,0) ft maps to (anchorLat, anchorLng).
  // When omitted a sensible default is used so basemap still renders.
  anchorLat?: number;
  anchorLng?: number;
}

type Tool = "select" | "addPole" | "addSpan" | "moveConductor" | "delete" | "rotate" | "road" | "building" | "measure";

const px = (n: number) => n.toFixed(2);

export function PlanEditor2D({
  poles, spans, activePoleId, selectedSpanId, crossedSpanIds, features = [], onFeaturesChange,
  onSelectPole, onSelectSpan, onMovePole, onRotatePole,
  onAddPole, onAddSpan, onDeletePole, onDeleteSpan, onReassignEndpoint, onAutoFixCrossings,
  anchorLat, anchorLng,
}: Props) {
  const svgRef = useRef<SVGSVGElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [tool, setTool] = useState<Tool>("select");
  const [zoom, setZoom] = useState(1.2);           // px per ft
  const [pan, setPan] = useState({ x: 400, y: 300 });
  const [dragging, setDragging] = useState<
    | { kind: "pan"; startX: number; startY: number; panX: number; panY: number }
    | { kind: "pole"; id: string }
    | { kind: "endpoint"; spanId: string; which: "from" | "to"; cursor: { x: number; z: number } }
    | null
  >(null);
  const [spanPick, setSpanPick] = useState<string | null>(null);
  const [drawing, setDrawing] = useState<PlanFeature | null>(null);
  const [measure, setMeasure] = useState<{ a: { x: number; z: number }; b: { x: number; z: number } } | null>(null);

  // Basemap state
  const [basemapOn, setBasemapOn] = useState(true);
  const [basemap, setBasemap] = useState<BasemapProvider>("esri-imagery");
  const [basemapOpacity, setBasemapOpacity] = useState(0.85);
  const [basemapDark, setBasemapDark] = useState(false);
  const [layerVis, setLayerVis] = useState<LayerVisibility>(DEFAULT_LAYER_VISIBILITY);
  const [basemapPanelOpen, setBasemapPanelOpen] = useState(false);
  const [viewport, setViewport] = useState({ w: 0, h: 0 });

  useEscapeHandler(ESCAPE_PRIORITY.TOOL_STEP, () => {
    if (dragging) { setDragging(null); return "Cancelled drag"; }
    if (drawing) { setDrawing(null); return "Cancelled drawing"; }
    if (spanPick) { setSpanPick(null); return "Cancelled span placement"; }
    if (measure) { setMeasure(null); return "Cleared measurement"; }
    if (basemapPanelOpen) { setBasemapPanelOpen(false); return true; }
    return false;
  });
  useEscapeHandler(ESCAPE_PRIORITY.TOOL_MODE, () => {
    if (tool === "select") return false;
    setTool("select");
    return "Returned to Select tool";
  });

  // Derive geographic anchor for world-origin (0,0) ft.
  //  - explicit prop wins.
  //  - else back-solve from the first pole with GPS: subtract its layout offset
  //    so tiles align regardless of where the pole sits in the layout frame.
  //  - else fall back to a sensible default so the basemap still renders.
  const derivedAnchor = useMemo(() => {
    if (typeof anchorLat === "number" && typeof anchorLng === "number") return { lat: anchorLat, lng: anchorLng };
    const p = poles.find((pp) => typeof pp.gpsLat === "number" && typeof pp.gpsLng === "number"
      && Number.isFinite(pp.gpsLat) && Number.isFinite(pp.gpsLng));
    if (p) {
      const R = 6378137;
      const FT_TO_M = 0.3048;
      const lat0 = p.gpsLat as number;
      const cosLat = Math.cos((lat0 * Math.PI) / 180);
      // world (+x)=east, world (+z)=south. Anchor is pole minus its ENU offset.
      const dEastM = -(p.layoutX_ft ?? 0) * FT_TO_M;
      const dNorthM = (p.layoutZ_ft ?? 0) * FT_TO_M;
      const dLat = (dNorthM / R) * (180 / Math.PI);
      const dLng = (dEastM / (R * cosLat)) * (180 / Math.PI);
      return { lat: lat0 + dLat, lng: (p.gpsLng as number) + dLng };
    }
    return { lat: 37.7749, lng: -122.4194 };
  }, [anchorLat, anchorLng, poles]);


  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => {
      const r = el.getBoundingClientRect();
      setViewport({ w: r.width, h: r.height });
    });
    ro.observe(el);
    const r = el.getBoundingClientRect();
    setViewport({ w: r.width, h: r.height });
    return () => ro.disconnect();
  }, []);


  const worldToScreen = useCallback(
    (x: number, z: number) => ({ x: pan.x + x * zoom, y: pan.y + z * zoom }),
    [pan, zoom],
  );
  const screenToWorld = useCallback(
    (sx: number, sy: number) => ({ x: (sx - pan.x) / zoom, z: (sy - pan.y) / zoom }),
    [pan, zoom],
  );

  const clientToSvg = useCallback((clientX: number, clientY: number) => {
    const el = svgRef.current;
    if (!el) return { x: 0, y: 0 };
    const rect = el.getBoundingClientRect();
    return { x: clientX - rect.left, y: clientY - rect.top };
  }, []);

  // Fit to poles
  const fit = useCallback(() => {
    const el = svgRef.current;
    if (!el || poles.length === 0) return;
    const rect = el.getBoundingClientRect();
    const xs = poles.map((p) => p.layoutX_ft);
    const zs = poles.map((p) => p.layoutZ_ft ?? 0);
    const minX = Math.min(...xs) - 40, maxX = Math.max(...xs) + 40;
    const minZ = Math.min(...zs) - 40, maxZ = Math.max(...zs) + 40;
    const w = Math.max(1, maxX - minX), h = Math.max(1, maxZ - minZ);
    const z = Math.min(rect.width / w, rect.height / h) * 0.9;
    setZoom(z);
    setPan({
      x: rect.width / 2 - ((minX + maxX) / 2) * z,
      y: rect.height / 2 - ((minZ + maxZ) / 2) * z,
    });
  }, [poles]);

  useEffect(() => { fit(); /* fit once on mount */ // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const onWheel = (e: React.WheelEvent<SVGSVGElement>) => {
    e.preventDefault();
    const { x, y } = clientToSvg(e.clientX, e.clientY);
    const world = screenToWorld(x, y);
    const factor = e.deltaY < 0 ? 1.15 : 1 / 1.15;
    const next = Math.max(0.05, Math.min(60, zoom * factor));
    setZoom(next);
    setPan({ x: x - world.x * next, y: y - world.z * next });
  };

  const onMouseDown = (e: React.MouseEvent<SVGSVGElement>) => {
    if (e.button === 1 || e.button === 2 || (e.button === 0 && e.shiftKey)) {
      e.preventDefault();
      setDragging({ kind: "pan", startX: e.clientX, startY: e.clientY, panX: pan.x, panY: pan.y });
      return;
    }
    const { x: sx, y: sy } = clientToSvg(e.clientX, e.clientY);
    const w = screenToWorld(sx, sy);

    if (tool === "addPole") { onAddPole(Math.round(w.x), Math.round(w.z)); return; }

    if (tool === "measure") {
      if (!measure) setMeasure({ a: w, b: w });
      else setMeasure(null);
      return;
    }

    if (tool === "road" || tool === "building") {
      if (!drawing) {
        setDrawing({ id: Math.random().toString(36).slice(2), kind: tool, points: [w] });
      } else {
        setDrawing({ ...drawing, points: [...drawing.points, w] });
      }
      return;
    }
  };

  const onMouseMove = (e: React.MouseEvent<SVGSVGElement>) => {
    if (dragging?.kind === "pan") {
      setPan({ x: dragging.panX + (e.clientX - dragging.startX), y: dragging.panY + (e.clientY - dragging.startY) });
      return;
    }
    if (dragging?.kind === "pole") {
      // Freehand pole dragging is intentionally disabled: poles move only by
      // entering exact X/Y coordinates in the properties panel.
      return;
    }

    if (dragging?.kind === "endpoint") {
      const { x: sx, y: sy } = clientToSvg(e.clientX, e.clientY);
      const w = screenToWorld(sx, sy);
      setDragging({ ...dragging, cursor: w });
      return;
    }
    if (measure) {
      const { x: sx, y: sy } = clientToSvg(e.clientX, e.clientY);
      setMeasure({ a: measure.a, b: screenToWorld(sx, sy) });
    }
  };

  const nearestPoleTo = (w: { x: number; z: number }, excludeId?: string): PoleState | null => {
    let best: PoleState | null = null;
    let bestD = Infinity;
    for (const p of poles) {
      if (p.id === excludeId) continue;
      const dx = p.layoutX_ft - w.x, dz = (p.layoutZ_ft ?? 0) - w.z;
      const d = Math.hypot(dx, dz);
      if (d < bestD) { bestD = d; best = p; }
    }
    return bestD < 40 ? best : null;   // snap within 40 ft
  };

  const onMouseUp = () => {
    if (dragging?.kind === "endpoint" && onReassignEndpoint) {
      const target = nearestPoleTo(dragging.cursor);
      const span = spans.find((s) => s.id === dragging.spanId);
      if (target && span) {
        const currentPoleId = dragging.which === "from" ? span.fromPoleId : span.toPoleId;
        if (target.id !== currentPoleId) onReassignEndpoint(dragging.spanId, dragging.which, target.id);
      }
    }
    setDragging(null);
  };

  const finishDrawing = () => {
    if (drawing && drawing.points.length >= 2 && onFeaturesChange) {
      onFeaturesChange([...features, drawing]);
    }
    setDrawing(null);
  };

  const handlePoleMouseDown = (e: React.MouseEvent, p: PoleState) => {
    e.stopPropagation();
    if (tool === "select" || tool === "moveConductor") {
      // Poles are locked in Plan View — select only. Reposition them in 3D View.
      onSelectPole(p.id);
    } else if (tool === "addSpan") {
      if (!spanPick) setSpanPick(p.id);
      else if (spanPick !== p.id) { onAddSpan(spanPick, p.id); setSpanPick(null); }
      else setSpanPick(null);
    } else if (tool === "delete") {
      onDeletePole(p.id);
    } else if (tool === "rotate") {
      const cur = p.headingDeg ?? 0;
      onRotatePole(p.id, (cur + 15) % 360);
    }
  };

  const handleSpanClick = (e: React.MouseEvent, s: Span) => {
    e.stopPropagation();
    if (tool === "delete") onDeleteSpan(s.id);
    else onSelectSpan(s.id, e.shiftKey || e.metaKey || e.ctrlKey);
  };

  const handleEndpointMouseDown = (e: React.MouseEvent, spanId: string, which: "from" | "to", world: { x: number; z: number }) => {
    e.stopPropagation();
    if (tool !== "moveConductor" && tool !== "select") return;
    setDragging({ kind: "endpoint", spanId, which, cursor: world });
    onSelectSpan(spanId, false);
  };

  // Layout maths for grid
  const gridSpacing = zoom < 0.4 ? 100 : zoom < 1 ? 50 : zoom < 3 ? 20 : 10;
  const gridLines = useMemo(() => {
    const el = svgRef.current;
    if (!el) return { verts: [] as number[], horiz: [] as number[], w: 0, h: 0 };
    const rect = el.getBoundingClientRect();
    const w = rect.width, h = rect.height;
    const minWX = -pan.x / zoom, maxWX = (w - pan.x) / zoom;
    const minWZ = -pan.y / zoom, maxWZ = (h - pan.y) / zoom;
    const startX = Math.floor(minWX / gridSpacing) * gridSpacing;
    const startZ = Math.floor(minWZ / gridSpacing) * gridSpacing;
    const verts: number[] = [], horiz: number[] = [];
    for (let x = startX; x <= maxWX; x += gridSpacing) verts.push(x);
    for (let z = startZ; z <= maxWZ; z += gridSpacing) horiz.push(z);
    return { verts, horiz, w, h };
  }, [pan, zoom, gridSpacing]);

  const measureFt = measure ? Math.hypot(measure.b.x - measure.a.x, measure.b.z - measure.a.z) : 0;

  return (
    <div ref={containerRef} className="relative w-full h-full bg-background overflow-hidden">
      {/* Basemap tiles — sits BEHIND everything so engineering objects stay on top */}
      {basemapOn && (
        <BasemapLayer
          provider={basemap}
          opacity={basemapOpacity}
          darkMode={basemapDark}
          layers={layerVis}
          anchorLat={derivedAnchor.lat}
          anchorLng={derivedAnchor.lng}
          width={viewport.w}
          height={viewport.h}
          pxPerFt={zoom}
          panX={pan.x}
          panY={pan.y}
        />
      )}

      {/* Toolbar */}
      <div className="absolute top-2 left-2 z-10 flex flex-col gap-1 rounded-lg border border-border bg-surface/95 backdrop-blur p-1 shadow-elevation-1">
        {[
          { id: "select" as Tool, label: "Select / Move", Icon: MousePointer2 },
          { id: "addPole" as Tool, label: "Add Pole", Icon: Plus },
          { id: "addSpan" as Tool, label: "Add Span (click 2 poles)", Icon: Cable },
          { id: "moveConductor" as Tool, label: "Move Conductor (drag endpoints)", Icon: Move },
          { id: "rotate" as Tool, label: "Rotate pole +15°", Icon: RotateCw },
          { id: "delete" as Tool, label: "Delete", Icon: Trash2 },
          { id: "road" as Tool, label: "Capture Road", Icon: RoadIcon },
          { id: "building" as Tool, label: "Capture Building", Icon: Building2 },
          { id: "measure" as Tool, label: "Measure", Icon: Ruler },
        ].map((t) => (
          <button
            key={t.id}
            title={t.label}
            onClick={() => { setTool(t.id); setSpanPick(null); if (drawing) finishDrawing(); if (t.id !== "measure") setMeasure(null); }}
            className={cn(
              "w-8 h-8 flex items-center justify-center rounded-md text-xs",
              tool === t.id ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-accent hover:text-foreground",
            )}
          >
            <t.Icon className="w-4 h-4" />
          </button>
        ))}
      </div>

      <div className="absolute top-2 right-2 z-10 flex items-center gap-1 rounded-lg border border-border bg-surface/95 backdrop-blur px-2 py-1 shadow-elevation-1 text-[11px]">
        <button
          onClick={() => setBasemapOn((v) => !v)}
          title={basemapOn ? "Turn basemap OFF" : "Turn basemap ON"}
          className={cn("px-1.5 py-0.5 rounded border text-[10px] flex items-center gap-1",
            basemapOn ? "border-primary bg-primary/10 text-primary" : "border-border text-muted-foreground")}
        >
          <MapIcon className="w-3 h-3" />{basemapOn ? "ON" : "OFF"}
        </button>
        <button
          onClick={() => setBasemapPanelOpen((v) => !v)}
          title="Basemap settings"
          className={cn("px-1.5 py-0.5 rounded border text-[10px] flex items-center gap-1",
            basemapPanelOpen ? "border-primary bg-primary/10 text-primary" : "border-border text-muted-foreground hover:text-foreground")}
        >
          <Layers className="w-3 h-3" />Basemap
        </button>
        <span className="mx-1 h-4 w-px bg-border" />
        <button onClick={() => setZoom((z) => Math.min(60, z * 1.25))} className="px-1.5 hover:text-primary">＋</button>
        <span className="font-mono w-14 text-center">{px(zoom)} px/ft</span>
        <button onClick={() => setZoom((z) => Math.max(0.05, z / 1.25))} className="px-1.5 hover:text-primary">－</button>
        <button onClick={fit} title="Fit" className="ml-1 p-1 hover:text-primary"><Maximize2 className="w-3.5 h-3.5" /></button>
      </div>

      {basemapPanelOpen && (
        <div className="absolute top-12 right-2 z-20 w-64 rounded-lg border border-border bg-surface/98 backdrop-blur p-3 shadow-elevation-2 text-[11px] space-y-3">
          <div className="flex items-center justify-between">
            <span className="font-semibold text-foreground">Basemap</span>
            <div className="flex items-center gap-1">
              <button
                onClick={() => setBasemapDark(false)}
                className={cn("p-1 rounded", !basemapDark ? "bg-primary/15 text-primary" : "text-muted-foreground")}
                title="Light mode"
              ><Sun className="w-3 h-3" /></button>
              <button
                onClick={() => setBasemapDark(true)}
                className={cn("p-1 rounded", basemapDark ? "bg-primary/15 text-primary" : "text-muted-foreground")}
                title="Dark mode"
              ><Moon className="w-3 h-3" /></button>
            </div>
          </div>

          <div>
            <label className="block text-[10px] text-muted-foreground mb-1">Provider</label>
            <select
              value={basemap}
              onChange={(e) => { setBasemap(e.target.value as BasemapProvider); setBasemapOn(true); }}
              className="w-full rounded border border-border bg-background px-2 py-1 text-[11px]"
            >
              {(Object.keys(BASEMAP_LABELS) as BasemapProvider[]).map((k) => (
                <option key={k} value={k}>{BASEMAP_LABELS[k]}</option>
              ))}
            </select>
          </div>

          <div>
            <div className="flex items-center justify-between mb-1">
              <span className="text-[10px] text-muted-foreground">Transparency</span>
              <span className="font-mono text-[10px]">{Math.round(basemapOpacity * 100)}%</span>
            </div>
            <input
              type="range" min={0} max={100} step={5}
              value={Math.round(basemapOpacity * 100)}
              onChange={(e) => setBasemapOpacity(Number(e.target.value) / 100)}
              className="w-full accent-primary"
            />
          </div>

          <div>
            <div className="text-[10px] text-muted-foreground mb-1">Layer visibility</div>
            <div className="grid grid-cols-2 gap-x-2 gap-y-1">
              {(Object.keys(layerVis) as (keyof LayerVisibility)[]).map((k) => (
                <label key={k} className="flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={layerVis[k]}
                    onChange={(e) => setLayerVis((prev) => ({ ...prev, [k]: e.target.checked }))}
                    className="accent-primary"
                  />
                  <span className="capitalize">{k}</span>
                </label>
              ))}
            </div>
            <p className="mt-1 text-[9px] text-muted-foreground leading-snug">
              Note: some raster providers bake layers into a single tile — toggles hide overlays and captured features where possible.
            </p>
          </div>
        </div>
      )}

      {crossedSpanIds && crossedSpanIds.size > 0 && (
        <div className="absolute top-2 left-1/2 -translate-x-1/2 z-10 flex items-center gap-2 rounded-md border border-destructive/50 bg-destructive/10 backdrop-blur px-2 py-1 text-[11px] text-destructive shadow-elevation-1">
          <span className="font-semibold">⚠ Conductor crossing detected.</span>
          {onAutoFixCrossings && (
            <button onClick={onAutoFixCrossings} className="px-2 py-0.5 rounded bg-destructive text-destructive-foreground hover:opacity-90">Auto Fix Crossing</button>
          )}
        </div>
      )}

      {drawing && (
        <div className="absolute bottom-2 left-2 z-10 flex items-center gap-2 rounded-md border border-border bg-surface/95 backdrop-blur px-2 py-1 text-[11px]">
          Drawing {drawing.kind} · {drawing.points.length} pts
          <button onClick={finishDrawing} className="px-2 py-0.5 rounded bg-primary text-primary-foreground">Finish</button>
          <button onClick={() => setDrawing(null)} className="px-2 py-0.5 rounded border border-border">Cancel</button>
        </div>
      )}

      {spanPick && (
        <div className="absolute bottom-2 right-2 z-10 rounded-md border border-primary bg-primary/10 px-2 py-1 text-[11px] text-primary">
          Pick target pole…
        </div>
      )}


      <div className="absolute bottom-2 left-1/2 -translate-x-1/2 z-10 text-[10px] text-muted-foreground bg-surface/80 backdrop-blur rounded px-2 py-0.5 border border-border">
        Grid {gridSpacing} ft · Shift+drag or right-drag to pan · Wheel to zoom
      </div>

      <svg
        ref={svgRef}
        className="w-full h-full select-none"
        onWheel={onWheel}
        onMouseDown={onMouseDown}
        onMouseMove={onMouseMove}
        onMouseUp={onMouseUp}
        onMouseLeave={onMouseUp}
        onContextMenu={(e) => e.preventDefault()}
        onDoubleClick={() => { if (drawing) finishDrawing(); }}
        style={{ cursor: dragging?.kind === "pan" ? "grabbing" : tool === "addPole" ? "crosshair" : "default" }}
      >
        <TerrainPlanLayer project={(x, z) => [pan.x + x * zoom, pan.y + z * zoom]} />
        {/* Grid */}
        <g stroke="hsl(var(--border))" strokeWidth={0.5} opacity={0.6}>
          {gridLines.verts.map((x) => {
            const sx = pan.x + x * zoom;
            return <line key={"v" + x} x1={sx} y1={0} x2={sx} y2={gridLines.h} />;
          })}
          {gridLines.horiz.map((z) => {
            const sy = pan.y + z * zoom;
            return <line key={"h" + z} x1={0} y1={sy} x2={gridLines.w} y2={sy} />;
          })}
        </g>
        {/* Axes */}
        <g stroke="hsl(var(--primary))" strokeWidth={1} opacity={0.7}>
          <line x1={0} y1={pan.y} x2={gridLines.w} y2={pan.y} />
          <line x1={pan.x} y1={0} x2={pan.x} y2={gridLines.h} />
        </g>

        {/* Roads and buildings (captured features) — respect layer toggles */}
        {features.map((f) => {
          if (f.kind === "road" && !layerVis.roads) return null;
          if (f.kind === "building" && !layerVis.buildings) return null;
          const pts = f.points.map((p) => worldToScreen(p.x, p.z));
          if (f.kind === "road") {
            const d = pts.map((p, i) => (i === 0 ? "M" : "L") + p.x + "," + p.y).join(" ");
            return <path key={f.id} d={d} stroke="#78716c" strokeWidth={6} fill="none" strokeLinejoin="round" strokeLinecap="round" opacity={0.7} />;
          }
          const d = pts.map((p, i) => (i === 0 ? "M" : "L") + p.x + "," + p.y).join(" ") + " Z";
          return <path key={f.id} d={d} fill="#cbd5e1" stroke="#475569" strokeWidth={1} opacity={0.75} />;
        })}
        {drawing && (() => {
          const pts = drawing.points.map((p) => worldToScreen(p.x, p.z));
          const d = pts.map((p, i) => (i === 0 ? "M" : "L") + p.x + "," + p.y).join(" ") + (drawing.kind === "building" ? " Z" : "");
          return <path d={d} stroke="#0057D9" strokeWidth={2} strokeDasharray="4 3" fill={drawing.kind === "building" ? "rgba(0,87,217,0.15)" : "none"} />;
        })()}

        {/* Spans */}
        {spans.map((s) => {
          const from = poles.find((p) => p.id === s.fromPoleId);
          const to = poles.find((p) => p.id === s.toPoleId);
          if (!from || !to) return null;
          const a = worldToScreen(from.layoutX_ft, from.layoutZ_ft ?? 0);
          const b = worldToScreen(to.layoutX_ft, to.layoutZ_ft ?? 0);
          const active = selectedSpanId === s.id;
          const crossed = crossedSpanIds?.has(s.id);
          const strokeColor = crossed ? "#dc2626" : s.color;
          const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
          const showHandles = active && (tool === "moveConductor" || tool === "select");
          const dragEnd = dragging?.kind === "endpoint" && dragging.spanId === s.id ? dragging : null;
          const aRender = dragEnd?.which === "from" ? worldToScreen(dragEnd.cursor.x, dragEnd.cursor.z) : a;
          const bRender = dragEnd?.which === "to" ? worldToScreen(dragEnd.cursor.x, dragEnd.cursor.z) : b;
          return (
            <g key={s.id} onMouseDown={(e) => handleSpanClick(e, s)} className="cursor-pointer">
              <line
                x1={aRender.x} y1={aRender.y} x2={bRender.x} y2={bRender.y}
                stroke={strokeColor}
                strokeWidth={active ? 3.5 : crossed ? 2.5 : 2}
                strokeDasharray={crossed ? "6 3" : undefined}
                opacity={0.95}
              />
              <text x={mid.x} y={mid.y - 5} fontSize={9.5} fontWeight={500} fontFamily="var(--font-mono)" fill={crossed ? "#dc2626" : "hsl(var(--foreground))"} stroke="hsl(var(--background))" strokeWidth={3} paintOrder="stroke" textAnchor="middle">
                {s.size} · {Math.round(s.span_ft)}ft{crossed ? " ⚠" : ""}
              </text>
              {showHandles && (
                <>
                  <circle
                    cx={aRender.x} cy={aRender.y} r={6}
                    fill="hsl(var(--background))" stroke="hsl(var(--primary))" strokeWidth={2}
                    style={{ cursor: "grab" }}
                    onMouseDown={(e) => handleEndpointMouseDown(e, s.id, "from", { x: from.layoutX_ft, z: from.layoutZ_ft ?? 0 })}
                  />
                  <circle
                    cx={bRender.x} cy={bRender.y} r={6}
                    fill="hsl(var(--background))" stroke="hsl(var(--primary))" strokeWidth={2}
                    style={{ cursor: "grab" }}
                    onMouseDown={(e) => handleEndpointMouseDown(e, s.id, "to", { x: to.layoutX_ft, z: to.layoutZ_ft ?? 0 })}
                  />
                </>
              )}
            </g>
          );
        })}

        {/* Measure */}
        {measure && (() => {
          const a = worldToScreen(measure.a.x, measure.a.z);
          const b = worldToScreen(measure.b.x, measure.b.z);
          const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
          return (
            <g>
              <line x1={a.x} y1={a.y} x2={b.x} y2={b.y} stroke="#dc2626" strokeWidth={1.5} strokeDasharray="4 3" />
              <text x={mid.x} y={mid.y - 6} textAnchor="middle" fontSize={10} fontWeight={600} fontFamily="var(--font-mono)" fill="#dc2626" stroke="hsl(var(--background))" strokeWidth={3} paintOrder="stroke">
                {measureFt.toFixed(1)} ft
              </text>
            </g>
          );
        })()}

        {/* Poles */}
        {poles.map((p) => {
          const s = worldToScreen(p.layoutX_ft, p.layoutZ_ft ?? 0);
          const active = p.id === activePoleId;
          const picking = spanPick === p.id;
          const heading = (p.headingDeg ?? 0) * Math.PI / 180;
          return (
            <g key={p.id} onMouseDown={(e) => handlePoleMouseDown(e, p)} className="cursor-pointer">
              {active && <circle cx={s.x} cy={s.y} r={14} fill="none" stroke="hsl(var(--primary))" strokeWidth={2} />}
              {picking && <circle cx={s.x} cy={s.y} r={16} fill="none" stroke="#f59e0b" strokeWidth={2} strokeDasharray="3 2" />}
              <circle
                cx={s.x} cy={s.y} r={8}
                fill={p.type === "wood" ? "#a97142" : p.type === "concrete" ? "#cbd5e1" : "#94a3b8"}
                stroke="#0f172a" strokeWidth={1.5}
              />
              {/* heading indicator */}
              <line
                x1={s.x} y1={s.y}
                x2={s.x + Math.cos(heading) * 16} y2={s.y + Math.sin(heading) * 16}
                stroke="#0f172a" strokeWidth={1.5}
              />
              <text x={s.x + 12} y={s.y - 8} fontSize={10} fontWeight={600} fontFamily="var(--font-sans)" fill="hsl(var(--foreground))" stroke="hsl(var(--background))" strokeWidth={3} paintOrder="stroke">
                {p.label}
              </text>
              <text x={s.x + 12} y={s.y + 3} fontSize={8.5} fontFamily="var(--font-mono)" fill="hsl(var(--muted-foreground))" stroke="hsl(var(--background))" strokeWidth={2.5} paintOrder="stroke">
                {p.height_ft}ft · {p.type}
              </text>
            </g>
          );
        })}
      </svg>
    </div>
  );
}
