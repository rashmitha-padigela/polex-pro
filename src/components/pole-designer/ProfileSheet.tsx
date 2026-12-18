// Profile Sheet Generator — longitudinal engineering profile view.
// Renders an SVG engineering graph with dual elevation scales, station scale,
// ground profile, pole callouts, conductor sag curves, and NESC clearance
// labels. Exports high-quality vector PDFs at common paper sizes.

import { useMemo, useState, useCallback, useRef, useEffect } from "react";
import { fetchStaticMap } from "@/lib/staticmap.functions";

import { Download, Plus, Trash2, Edit3, ZoomIn, ZoomOut, Maximize2, Move } from "lucide-react";
import type { PoleState, Span, ConductorClass } from "./types";
import { aboveGroundHeight, embedDepth } from "./types";
import { conductorColor } from "@/lib/conductors";
import { requiredGroundClearance, requiredWireWireSeparation, type ClearanceSurface } from "./nesc";
import { exportProfilePdf, PAPER as PAPER_PT, type PaperSize, type Orientation } from "@/lib/pdf/profile-sheet";
import type { ClearanceStatus } from "@/lib/clearance";
import { DEFAULT_UNIT_FORMAT, UNIT_SYSTEM_LABEL, formatClearance, formatLength, type UnitFormat, type UnitSystem } from "@/lib/units";
import { resolveLabelLayout, type LabelBox, type LabelOffset } from "./labelLayout";
import { toast } from "sonner";
import { poleRoute } from "@/lib/pole-route";

// ---------- Types ----------

export interface GridConfig {
  vMin: number; vMax: number; vInterval: number;
  hMin: number; hMax: number; hInterval: number;
  minorDivisions: number;
}

export interface StyleConfig {
  gridMajor: string;
  gridMinor: string;
  axisText: string;
  ground: string;
  poleColor: string;
  poleWidth: number;
  lineWidth: number;
  textSize: number;
  font: string;
  background: string;
  calloutBg: string;
  calloutText: string;
}

export interface Annotation {
  id: string;
  x: number;      // station ft
  y: number;      // elevation ft
  text: string;
  color?: string;
}

export interface PinnedDim {
  id: string;
  station: number;
  ground: number;
  rows: Array<{ y: number; kind: ConductorClass; color: string; label: string }>;
}

/**
 * A clearance the user explicitly picked by clicking the sheet. Nothing else is
 * drawn or exported — only these picks.
 */
export interface PickedClearance {
  id: string;
  type: "ground" | "cable";
  station: number;
  upperY: number;
  lowerY: number;
  upperLabel: string;
  lowerLabel: string;
  clearance: number;
  required: number | null;
  pass: boolean;
  /** User-editable annotation text. Falls back to the auto-generated label. */
  label?: string;
}

/** Default caption for a picked clearance when the user hasn't edited it. */
export function defaultPickLabel(pk: Pick<PickedClearance,
  "upperLabel" | "lowerLabel" | "clearance" | "required" | "pass">,
  fmt: UnitFormat = DEFAULT_UNIT_FORMAT): string {
  const reqText = pk.required == null ? "REVIEW" : `req ${formatLength(pk.required, fmt)}`;
  const status = pk.pass ? "OK" : "FAIL";
  return `${pk.upperLabel} \u2192 ${pk.lowerLabel} ${formatClearanceMaybe(pk.clearance, pk.required, fmt)} (${reqText}) ${status}`;
}

function statusColor(s: ClearanceStatus): string {
  return s === "pass" ? "#065f46" : s === "warn" ? "#ca8a04" : s === "fail" ? "#b91c1c" : "#6b7280";
}
function statusText(s: ClearanceStatus): string {
  return s === "pass" ? "PASS" : s === "warn" ? "WARN" : s === "fail" ? "FAIL" : "REVIEW";
}
function formatClearanceMaybe(clearance: number, required: number | null, fmt: UnitFormat): string {
  if (required == null || !Number.isFinite(clearance)) {
    return Number.isFinite(clearance) ? `${formatLength(clearance, fmt)} (REVIEW)` : "— (REVIEW)";
  }
  return formatClearance(clearance, required, fmt);
}




export interface TitleBlock {
  company: string;
  project: string;
  drawingNumber: string;
  revision: string;
  engineer: string;
  date: string;
  scaleNote: string;
}

/** Which clearance family the sheet (and the exported PDF) displays. */
export type ClearanceMode = "none" | "ground" | "cable" | "both";

export const CLEARANCE_MODE_LABEL: Record<ClearanceMode, string> = {
  none: "None",
  ground: "Cable → Ground",
  cable: "Cable → Cable",
  both: "Both",
};

interface Props {
  poles: PoleState[];
  spans: Span[];
}


// ---------- Helpers ----------

// Voltage is read from the originating attachment so the correct Table 232-1
// column is selected. Missing or invalid voltage on an energized conductor
// yields a null requirement → REVIEW, never a default.
function voltageForSpan(poles: PoleState[], span: Span): number | null {
  const fromPole = poles.find((p) => p.id === span.fromPoleId);
  const att = fromPole?.attachments.find((a) => a.id === span.fromRef);
  const raw = att?.props?.voltage_kV;
  if (raw === "" || raw == null) return null;
  const n = Number(raw);
  return Number.isFinite(n) ? n : null;
}

// Parabolic sag: y at fraction t of span (0..1) below straight-line chord.
function sagAt(t: number, sag: number): number {
  // 4*sag*t*(1-t) — vertex at midspan
  return 4 * sag * t * (1 - t);
}

interface SpanGeom {
  span: Span;
  fromIdx: number; toIdx: number;
  stationFrom: number; stationTo: number;
  attachFromY: number; attachToY: number; // elevation ft
  lowestY: number; lowestStation: number;
  groundAtLowest: number;
  clearance: number;
  required: number | null;
  status: ClearanceStatus;
}

// ---------- Component ----------

const DEFAULT_STYLE: StyleConfig = {
  gridMajor: "#94a3b8",
  gridMinor: "#e2e8f0",
  axisText: "#0f172a",
  ground: "#78350f",
  poleColor: "#1e293b",
  poleWidth: 2.5,
  lineWidth: 1.6,
  textSize: 10,
  font: "Helvetica, Arial, sans-serif",
  background: "#ffffff",
  calloutBg: "#e5e7eb",
  calloutText: "#0f172a",
};

export function ProfileSheet({ poles, spans }: Props) {
  const [style, setStyle] = useState<StyleConfig>(DEFAULT_STYLE);
  const [surface, setSurface] = useState<ClearanceSurface>("road_truck");
  // What the sheet shows for clearances. Nothing extra is drawn unless the
  // user asks for it — the PDF export mirrors this selection exactly.
  const [unitFmt, setUnitFmt] = useState<UnitFormat>(DEFAULT_UNIT_FORMAT);
  const [clearanceMode, setClearanceMode] = useState<ClearanceMode>("none");
  const showNesc = clearanceMode !== "none";
  const showGroundClr = clearanceMode === "ground" || clearanceMode === "both";
  const showCableClr = clearanceMode === "cable" || clearanceMode === "both";
  // Google satellite/road imagery behind the PLAN VIEW band. OFF by default;
  // when ON the exact same image is embedded into the exported PDF.
  const [planMapOn, setPlanMapOn] = useState(false);
  const [planMapType, setPlanMapType] = useState<"hybrid" | "satellite" | "roadmap">("hybrid");
  const [planMapImg, setPlanMapImg] = useState<string | null>(null);
  const [planMapBusy, setPlanMapBusy] = useState(false);
  const [showConductors, setShowConductors] = useState<Record<ConductorClass, boolean>>({
    primary: true, secondary: true, neutral: true, communication: true, transmission: true,
  });

  const [paperSize, setPaperSize] = useState<PaperSize>("ANSI B");
  const [orientation, setOrientation] = useState<Orientation>("landscape");
  const [annotations, setAnnotations] = useState<Annotation[]>([]);
  const [annotMode, setAnnotMode] = useState(false);
  const [measureMode, setMeasureMode] = useState(false);
  const [measurePoint, setMeasurePoint] = useState<{ station: number; elev: number } | null>(null);
  // Click-to-pick clearances: the user clicks a spot on the profile, chooses
  // cable → ground or cable → cable, and only those picks are drawn/exported.
  const [pickMode, setPickMode] = useState(true);
  const [pickAt, setPickAt] = useState<number | null>(null);
  const [picks, setPicks] = useState<PickedClearance[]>([]);
  const [editingPickId, setEditingPickId] = useState<string | null>(null);

  // Pinned dimensions the user has explicitly saved. Each captures the station
  // and the elevations of every conductor + ground at pick time. They render
  // on-screen AND get written into the exported PDF so what-you-see is
  // what-you-print.
  const [pinnedDims, setPinnedDims] = useState<PinnedDim[]>([]);


  // User-editable X/Y offsets per label id, applied on top of the auto layout.
  const [labelOffsets, setLabelOffsets] = useState<Record<string, LabelOffset>>({});
  const setOffset = (id: string, patch: Partial<LabelOffset>) =>
    setLabelOffsets((prev) => ({ ...prev, [id]: { dx: prev[id]?.dx ?? 0, dy: prev[id]?.dy ?? 0, ...patch } }));
  const resetOffsets = () => setLabelOffsets({});
  // Live drag state for label repositioning (Shift+drag on any label).
  const dragState = useRef<{ id: string; startX: number; startY: number; ox: number; oy: number } | null>(null);
  const startLabelDrag = (id: string) => (e: React.MouseEvent) => {
    if (!e.shiftKey) return;
    e.stopPropagation(); e.preventDefault();
    const cur = labelOffsets[id] ?? { dx: 0, dy: 0 };
    dragState.current = { id, startX: e.clientX, startY: e.clientY, ox: cur.dx, oy: cur.dy };
  };
  const onLabelDragMove = (e: React.MouseEvent) => {
    const d = dragState.current; if (!d) return;
    setOffset(d.id, { dx: d.ox + (e.clientX - d.startX), dy: d.oy + (e.clientY - d.startY) });
  };
  const endLabelDrag = () => { dragState.current = null; };
  const [titleBlock, setTitleBlock] = useState<TitleBlock>({
    company: "Engineering",
    project: "Utility Profile Sheet",
    drawingNumber: "PS-001",
    revision: "A",
    engineer: "Engineer",
    date: new Date().toLocaleDateString(),
    scaleNote: "1\" = 50'",
  });

  // Zoom & pan (viewer only; PDF export always renders at full resolution).
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const panState = useRef<{ startX: number; startY: number; ox: number; oy: number } | null>(null);
  const zoomIn = () => setZoom((z) => Math.min(8, +(z * 1.25).toFixed(3)));
  const zoomOut = () => setZoom((z) => Math.max(0.25, +(z / 1.25).toFixed(3)));
  const zoomFit = () => { setZoom(1); setPan({ x: 0, y: 0 }); };
  const onWheelZoom = (e: React.WheelEvent) => {
    if (!(e.ctrlKey || e.metaKey)) return;
    e.preventDefault();
    setZoom((z) => Math.max(0.25, Math.min(8, +(z * (e.deltaY < 0 ? 1.1 : 1 / 1.1)).toFixed(3))));
  };
  const onPanDown = (e: React.MouseEvent) => {
    if (e.button !== 1 && !e.altKey) return; // middle click or Alt+drag pans
    e.preventDefault();
    panState.current = { startX: e.clientX, startY: e.clientY, ox: pan.x, oy: pan.y };
  };
  const onPanMove = (e: React.MouseEvent) => {
    if (!panState.current) return;
    setPan({
      x: panState.current.ox + (e.clientX - panState.current.startX),
      y: panState.current.oy + (e.clientY - panState.current.startY),
    });
  };
  const onPanUp = () => { panState.current = null; };

  const route = useMemo(() => poleRoute(poles, spans), [poles, spans]);
  const sortedPoles = route.poles;
  const stations = route.stations;
  const poleIdx = useMemo(() => {
    const m = new Map<string, number>();
    sortedPoles.forEach((p, i) => m.set(p.id, i));
    return m;
  }, [sortedPoles]);

  // Auto grid range from data.
  const autoGrid = useMemo<GridConfig>(() => {
    const elevs = sortedPoles.map((p) => p.groundElevation_ft ?? 0);
    const tops = sortedPoles.map((p, i) => (elevs[i] ?? 0) + aboveGroundHeight(p));
    const maxE = Math.max(...tops, 100);
    const minE = Math.min(...elevs, 0);
    const totalLen = stations[stations.length - 1] ?? 200;
    const vRange = Math.max(50, Math.ceil((maxE - minE + 40) / 50) * 50);
    const vMin = Math.floor((minE - 20) / 50) * 50;
    return {
      vMin,
      vMax: vMin + vRange,
      vInterval: 50,
      hMin: 0,
      hMax: Math.ceil((totalLen + 100) / 50) * 50,
      hInterval: 50,
      minorDivisions: 5,
    };
  }, [sortedPoles, stations]);

  // ---- Sheet split: PLAN VIEW (upper band) + PROFILE VIEW (lower band) ----
  const [showPlan, setShowPlan] = useState(true);
  const [planFraction, setPlanFraction] = useState(0.34);

  // Scale control — AUTO fits the whole project area onto the chosen sheet,
  // MANUAL pins an engineering scale (ft per drawing inch) on each axis.
  const [scaleMode, setScaleMode] = useState<"auto" | "manual">("auto");
  const [hScaleFtPerIn, setHScaleFtPerIn] = useState(50);
  const [vScaleFtPerIn, setVScaleFtPerIn] = useState(50);

  // Usable paper area (inches) for the chosen sheet size/orientation.
  const paperIn = useMemo(() => {
    const [pw, ph] = PAPER_PT[paperSize];
    const W = orientation === "landscape" ? Math.max(pw, ph) : Math.min(pw, ph);
    const H = orientation === "landscape" ? Math.min(pw, ph) : Math.max(pw, ph);
    return { w: Math.max(1, (W - 88) / 72), h: Math.max(1, (H - 150) / 72) };
  }, [paperSize, orientation]);

  const profileIn = useMemo(
    () => Math.max(1, paperIn.h * (showPlan ? 1 - planFraction : 1)),
    [paperIn, showPlan, planFraction],
  );

  // Grid derived from the manual scale (when active), otherwise auto-fit.
  const scaledGrid = useMemo<GridConfig>(() => {
    if (scaleMode === "auto") return autoGrid;
    const hSpan = Math.ceil((hScaleFtPerIn * paperIn.w) / hScaleFtPerIn) * hScaleFtPerIn;
    const vSpan = Math.ceil((vScaleFtPerIn * profileIn) / vScaleFtPerIn) * vScaleFtPerIn;
    const centerV = (autoGrid.vMin + autoGrid.vMax) / 2;
    const vMin = Math.floor((centerV - vSpan / 2) / vScaleFtPerIn) * vScaleFtPerIn;
    return {
      vMin, vMax: vMin + vSpan, vInterval: vScaleFtPerIn,
      hMin: 0, hMax: hSpan, hInterval: hScaleFtPerIn,
      minorDivisions: 5,
    };
  }, [scaleMode, autoGrid, hScaleFtPerIn, vScaleFtPerIn, paperIn, profileIn]);

  const [grid, setGrid] = useState<GridConfig | null>(null);
  const [gridDirty, setGridDirty] = useState(false);
  const activeGrid = grid && gridDirty ? grid : scaledGrid;

  // Effective plotted scale for the title block / scale bars.
  const effScale = useMemo(() => ({
    h: (activeGrid.hMax - activeGrid.hMin) / paperIn.w,
    v: (activeGrid.vMax - activeGrid.vMin) / profileIn,
  }), [activeGrid, paperIn, profileIn]);

  // SVG viewport (drawing area) — dimensions in SVG units. The plan band sits
  // above the profile grid; the profile keeps its full 800-unit plot height.
  const BASE_TOP = 40;
  const PLAN_H = showPlan ? Math.round(800 * (planFraction / (1 - planFraction))) : 0;
  const PLAN_GAP = showPlan ? 30 : 0;
  const PADDING = { left: 70, right: 70, top: BASE_TOP + PLAN_H + PLAN_GAP, bottom: 60 };
  const DRAW_W = 1600;
  const DRAW_H = 900 + PLAN_H + PLAN_GAP;
  const plotW = DRAW_W - PADDING.left - PADDING.right;
  const plotH = DRAW_H - PADDING.top - PADDING.bottom;

  const xOf = useCallback((station: number) =>
    PADDING.left + ((station - activeGrid.hMin) / (activeGrid.hMax - activeGrid.hMin)) * plotW,
    [activeGrid, plotW, PADDING.left],
  );
  const yOf = useCallback((elev: number) =>
    PADDING.top + plotH - ((elev - activeGrid.vMin) / (activeGrid.vMax - activeGrid.vMin)) * plotH,
    [activeGrid, plotH, PADDING.top],
  );

  // Plan band lateral mapping: perpendicular offset (layoutZ) → SVG y.
  const planBand = useMemo(() => {
    const y0 = BASE_TOP, y1 = BASE_TOP + PLAN_H;
    const lat = sortedPoles.map((p) => p.layoutZ_ft ?? 0);
    const minL = Math.min(0, ...lat), maxL = Math.max(0, ...lat);
    const mid = (minL + maxL) / 2;
    const ftPerPxH = (activeGrid.hMax - activeGrid.hMin) / Math.max(1, plotW);
    const trueScaleFt = Math.max(1, PLAN_H * ftPerPxH);   // same scale as station axis
    const neededFt = (maxL - minL) * 1.35 + 20;
    const bandFt = Math.max(trueScaleFt, neededFt);
    return {
      y0, y1, bandFt, mid,
      trueScale: bandFt <= trueScaleFt + 1e-6,
      yOfLat: (l: number) => (y0 + y1) / 2 + ((l - mid) / bandFt) * PLAN_H,
    };
  }, [sortedPoles, activeGrid, plotW, PLAN_H]);

  // Ground elevation at any station via linear interpolation between poles.
  const groundAt = useCallback((station: number): number => {
    if (sortedPoles.length === 0) return 0;
    if (station <= stations[0]) return sortedPoles[0].groundElevation_ft ?? 0;
    if (station >= stations[stations.length - 1]) return sortedPoles[sortedPoles.length - 1].groundElevation_ft ?? 0;
    for (let i = 0; i < stations.length - 1; i++) {
      if (station >= stations[i] && station <= stations[i + 1]) {
        const t = (station - stations[i]) / (stations[i + 1] - stations[i] || 1);
        const e0 = sortedPoles[i].groundElevation_ft ?? 0;
        const e1 = sortedPoles[i + 1].groundElevation_ft ?? 0;
        return e0 + t * (e1 - e0);
      }
    }
    return 0;
  }, [sortedPoles, stations]);

  // Precompute span geometry & clearance.
  const spanGeoms = useMemo<SpanGeom[]>(() => {
    return spans.map((s) => {
      const fromIdx = poleIdx.get(s.fromPoleId) ?? -1;
      const toIdx = poleIdx.get(s.toPoleId) ?? -1;
      if (fromIdx < 0 || toIdx < 0) return null;
      const iA = Math.min(fromIdx, toIdx), iB = Math.max(fromIdx, toIdx);
      const pA = sortedPoles[iA], pB = sortedPoles[iB];
      const stA = stations[iA], stB = stations[iB];
      // Attachment elevation is looked up per conductor class so that Primary
      // rides above Neutral (and secondary/communication sit between) unless
      // the user has placed explicit attachments overriding the order.
      const attachA = resolveAttachHeight(pA, s.conductorType);
      const attachB = resolveAttachHeight(pB, s.conductorType);
      const yA = (pA.groundElevation_ft ?? 0) + attachA;
      const yB = (pB.groundElevation_ft ?? 0) + attachB;

      // Sample lowest point
      let lowY = Infinity, lowSt = stA, lowGround = 0, minClr = Infinity;
      const N = 40;
      for (let k = 0; k <= N; k++) {
        const t = k / N;
        const chordY = yA + (yB - yA) * t;
        const y = chordY - sagAt(t, s.sag_ft);
        const st = stA + (stB - stA) * t;
        const g = groundAt(st);
        const clr = y - g;
        if (clr < minClr) { minClr = clr; lowY = y; lowSt = st; lowGround = g; }
      }
      const kv = voltageForSpan(sortedPoles, s);
      const required = requiredGroundClearance(s.conductorType, kv, surface);
      const status: ClearanceStatus =
        required == null || !Number.isFinite(minClr) ? "needs_review"
        : minClr < required ? "fail"
        : minClr < required + 0.5 ? "warn"
        : "pass";
      return {
        span: s, fromIdx: iA, toIdx: iB,
        stationFrom: stA, stationTo: stB,
        attachFromY: yA, attachToY: yB,
        lowestY: lowY, lowestStation: lowSt,
        groundAtLowest: lowGround,
        clearance: minClr,
        required,
        status,
      };
    }).filter((x): x is SpanGeom => x !== null);
  }, [spans, sortedPoles, stations, poleIdx, groundAt, surface]);

  // Elevation of a specific span's conductor at a given station (with sag).
  const spanYAt = useCallback((g: SpanGeom, station: number): number | null => {
    if (station < g.stationFrom || station > g.stationTo) return null;
    const len = g.stationTo - g.stationFrom;
    const t = len > 0 ? (station - g.stationFrom) / len : 0;
    const chord = g.attachFromY + (g.attachToY - g.attachFromY) * t;
    return chord - sagAt(t, g.span.sag_ft);
  }, []);

  // NESC Rule 235 cable-to-cable vertical separation comes from the codified
  // table in nesc.ts. A null requirement means the pair is not modelled → REVIEW.
  interface PairClear {
    a: SpanGeom; b: SpanGeom;
    station: number; upperY: number; lowerY: number;
    clearance: number; required: number | null; pass: boolean;
    upperKind: ConductorClass; lowerKind: ConductorClass;
  }
  const cablePairs = useMemo<PairClear[]>(() => {
    const out: PairClear[] = [];
    for (let i = 0; i < spanGeoms.length; i++) {
      for (let j = i + 1; j < spanGeoms.length; j++) {
        const a = spanGeoms[i], b = spanGeoms[j];
        const s0 = Math.max(a.stationFrom, b.stationFrom);
        const s1 = Math.min(a.stationTo, b.stationTo);
        if (s1 <= s0) continue;
        let best: PairClear | null = null;
        const N = 30;
        for (let k = 0; k <= N; k++) {
          const st = s0 + ((s1 - s0) * k) / N;
          const ya = spanYAt(a, st); const yb = spanYAt(b, st);
          if (ya == null || yb == null) continue;
          const upper = ya >= yb ? a : b;
          const lower = ya >= yb ? b : a;
          const upperY = Math.max(ya, yb), lowerY = Math.min(ya, yb);
          const clr = upperY - lowerY;
          const req = requiredWireWireSeparation(upper.span.conductorType, lower.span.conductorType);
          const pass = req != null && clr >= req;
          if (!best || clr < best.clearance) {
            best = {
              a, b, station: st, upperY, lowerY, clearance: clr, required: req,
              pass,
              upperKind: upper.span.conductorType, lowerKind: lower.span.conductorType,
            };
          }
        }
        if (best) out.push(best);
      }
    }
    return out;
  }, [spanGeoms, spanYAt]);

  // Short, readable cable names (top→bottom of the vertical stack) used by
  // every clearance label so the sheet stays uncluttered.
  const cableName = useMemo(() => {
    const m = new Map<string, string>();
    [...spanGeoms]
      .sort((a, b) => Math.max(b.attachFromY, b.attachToY) - Math.max(a.attachFromY, a.attachToY))
      .forEach((g, i) => m.set(g.span.id, `Cable ${String.fromCharCode(65 + i)}`));
    return m;
  }, [spanGeoms]);
  const nameOf = useCallback((id: string) => cableName.get(id) ?? "Cable", [cableName]);

  // ---- Google imagery for the PLAN VIEW band ----
  // Fetched server-side as a data URL so the identical bitmap can be drawn in
  // the SVG preview and embedded into the exported PDF (WYSIWYG).
  useEffect(() => {
    if (!planMapOn || !showPlan) { setPlanMapImg(null); return; }
    const gps = sortedPoles.filter((p) => typeof p.gpsLat === "number" && typeof p.gpsLng === "number");
    if (gps.length === 0) { setPlanMapImg(null); return; }
    const lat = gps.reduce((s, p) => s + (p.gpsLat as number), 0) / gps.length;
    const lng = gps.reduce((s, p) => s + (p.gpsLng as number), 0) / gps.length;
    const widthFt = Math.max(50, activeGrid.hMax - activeGrid.hMin);
    const imgW = 640;
    const imgH = Math.max(64, Math.min(640, Math.round((imgW * PLAN_H) / Math.max(1, plotW))));
    const meters = widthFt * 0.3048;
    const zoomF = Math.log2((156543.03392 * Math.cos((lat * Math.PI) / 180) * imgW) / meters);
    const zoom = Math.max(1, Math.min(21, Math.round(zoomF)));
    let cancelled = false;
    setPlanMapBusy(true);
    fetchStaticMap({ data: { lat, lng, zoom, width: imgW, height: imgH, mapType: planMapType, scale: 2 } })
      .then((r) => { if (cancelled) return; setPlanMapImg(r.dataUrl); if (!r.dataUrl && r.error) toast.error(r.error); })
      .catch((e) => { if (!cancelled) { setPlanMapImg(null); toast.error(`Map unavailable: ${(e as Error).message}`); } })
      .finally(() => { if (!cancelled) setPlanMapBusy(false); });
    return () => { cancelled = true; };
  }, [planMapOn, planMapType, showPlan, sortedPoles, activeGrid.hMin, activeGrid.hMax, PLAN_H, plotW]);


  // Warn when vertical order violates the "primary above neutral" rule.
  const orderIssues = useMemo(() => {
    const issues: string[] = [];
    const primary = spanGeoms.find((g) => g.span.conductorType === "primary");
    const neutral = spanGeoms.find((g) => g.span.conductorType === "neutral");
    if (primary && neutral) {
      const midSt = (Math.max(primary.stationFrom, neutral.stationFrom) +
                     Math.min(primary.stationTo, neutral.stationTo)) / 2;
      const yp = spanYAt(primary, midSt);
      const yn = spanYAt(neutral, midSt);
      if (yp != null && yn != null && yp < yn) {
        issues.push(`Primary (${yp.toFixed(1)}′) is below Neutral (${yn.toFixed(1)}′) — check attachment heights.`);
      }
    }
    return issues;
  }, [spanGeoms, spanYAt]);

  // ---------- Grid lines ----------
  const vLines: number[] = [];
  for (let v = activeGrid.vMin; v <= activeGrid.vMax + 0.001; v += activeGrid.vInterval) vLines.push(v);
  const hLines: number[] = [];
  for (let h = activeGrid.hMin; h <= activeGrid.hMax + 0.001; h += activeGrid.hInterval) hLines.push(h);

  const handleSvgClick = (e: React.MouseEvent<SVGSVGElement>) => {
    const svg = e.currentTarget;
    const pt = svg.createSVGPoint();
    pt.x = e.clientX; pt.y = e.clientY;
    const ctm = svg.getScreenCTM();
    if (!ctm) return;
    const p = pt.matrixTransform(ctm.inverse());
    const station = activeGrid.hMin + ((p.x - PADDING.left) / plotW) * (activeGrid.hMax - activeGrid.hMin);
    const elev = activeGrid.vMin + ((PADDING.top + plotH - p.y) / plotH) * (activeGrid.vMax - activeGrid.vMin);
    if (annotMode) {
      const text = window.prompt("Annotation text:", "Note");
      if (!text) return;
      setAnnotations((prev) => [...prev, { id: crypto.randomUUID(), x: station, y: elev, text }]);
      return;
    }
    if (pickMode) {
      setPickAt(station);
      return;
    }
    if (measureMode) {
      setMeasurePoint({ station, elev });
    }
  };

  // Cables (spans) crossing the measurement station, top→bottom.
  const measureStack = useMemo(() => {
    if (!measurePoint) return null;
    const st = measurePoint.station;
    const rows = spanGeoms
      .map((g) => {
        const y = spanYAt(g, st);
        return y == null ? null : { g, y, kind: g.span.conductorType };
      })
      .filter((x): x is { g: SpanGeom; y: number; kind: ConductorClass } => x !== null)
      .sort((a, b) => b.y - a.y);
    const gnd = groundAt(st);
    return { station: st, rows, ground: gnd };
  }, [measurePoint, spanGeoms, spanYAt, groundAt]);

  // ---------- Click-to-pick clearance options at the clicked station ----------
  const pickOptions = useMemo(() => {
    if (pickAt == null) return null;
    const st = pickAt;
    const rows = spanGeoms
      .map((g) => {
        const y = spanYAt(g, st);
        return y == null ? null : { g, y };
      })
      .filter((x): x is { g: SpanGeom; y: number } => x !== null)
      .sort((a, b) => b.y - a.y);
    const ground = groundAt(st);
    const groundOpts = rows.map((r) => ({
      row: r,
      clearance: r.y - ground,
      required: r.g.required,
      pass: r.g.required != null && r.y - ground >= r.g.required,
    }));
    const pairOpts: Array<{
      upper: typeof rows[number]; lower: typeof rows[number];
      clearance: number; required: number | null; pass: boolean;
    }> = [];
    for (let i = 0; i < rows.length; i++) {
      for (let j = i + 1; j < rows.length; j++) {
        const upper = rows[i], lower = rows[j];
        const clr = upper.y - lower.y;
        const req = requiredWireWireSeparation(upper.g.span.conductorType, lower.g.span.conductorType);
        pairOpts.push({ upper, lower, clearance: clr, required: req, pass: req != null && clr >= req });
      }
    }
    return { station: st, ground, rows, groundOpts, pairOpts };
  }, [pickAt, spanGeoms, spanYAt, groundAt]);

  const addPick = useCallback((p: Omit<PickedClearance, "id">) => {
    setPicks((prev) => [...prev, { ...p, id: crypto.randomUUID() }]);
    setPickAt(null);
    toast.success(`Clearance added at STA ${p.station.toFixed(2)}′`);
  }, []);



  // ---------- Smart layout: pole callouts + clearance boxes ----------
  const clamp = { xMin: PADDING.left + 2, xMax: PADDING.left + plotW - 2,
                  yMin: PADDING.top + 2, yMax: PADDING.top + plotH - 2 };
  const CALLOUT_W = 150;
  const CALLOUT_H = 14 + 5 * 12;
  const CLR_W = 110, CLR_H = 30;

  const layoutBoxes = useMemo<LabelBox[]>(() => {
    const boxes: LabelBox[] = [];
    sortedPoles.forEach((p, i) => {
      const st = stations[i]; const gnd = p.groundElevation_ft ?? 0;
      boxes.push({
        id: `pole:${p.id}`,
        anchorX: xOf(st), anchorY: yOf(gnd),
        x: xOf(st) - CALLOUT_W / 2, y: yOf(gnd) + 40,
        width: CALLOUT_W, height: CALLOUT_H,
        priority: 100 - i, clamp,
      });
    });
    spanGeoms.forEach((g) => {
      boxes.push({
        id: `clr:${g.span.id}`,
        anchorX: xOf(g.lowestStation), anchorY: yOf(g.lowestY),
        x: xOf(g.lowestStation) - CLR_W / 2, y: yOf(g.lowestY) - 34,
        width: CLR_W, height: CLR_H,
        priority: 50, clamp,
      });
    });
    return boxes;
  }, [sortedPoles, stations, spanGeoms, xOf, yOf, plotW, plotH]);

  const resolvedLabels = useMemo(
    () => resolveLabelLayout(layoutBoxes, labelOffsets, { padding: 4 }),
    [layoutBoxes, labelOffsets],
  );
  const labelById = useMemo(() => {
    const m = new Map<string, typeof resolvedLabels[number]>();
    resolvedLabels.forEach((r) => m.set(r.id, r));
    return m;
  }, [resolvedLabels]);

  const handleExport = async () => {
    try {
      const { validatePoleCoordinates } = await import("@/lib/coordinates");
      const v = validatePoleCoordinates(sortedPoles);
      const errors = v.issues.filter((i) => i.severity === "error");
      const warns = v.issues.filter((i) => i.severity === "warn");
      if (errors.length) {
        toast.error(`Cannot export — ${errors.length} coordinate error(s): ${errors[0].label}: ${errors[0].message}`);
        return;
      }
      if (warns.length) toast.warning(`${warns.length} coordinate warning(s) — ${warns[0].label}: ${warns[0].message}`);
      await exportProfilePdf({
        poles: sortedPoles, spans, stations, spanGeoms,
        grid: activeGrid, style, showNesc, showConductors,
        annotations,
        titleBlock: {
          ...titleBlock,
          scaleNote: `H 1"=${Math.round(effScale.h)}' / V 1"=${Math.round(effScale.v)}'`,
        },
        paperSize, orientation, surface,
        labelOffsets,
        pinnedDims,
        // Only the clearances the user picked on screen are exported.
        picks,
        // PDF mirrors the on-screen selection exactly.

        clearanceMode,
        unitFormat: unitFmt,
        cableNames: Object.fromEntries(cableName),
        cablePairs: showCableClr
          ? cablePairs.map((p) => {
              const upperId = p.upperY >= p.lowerY && p.upperKind === p.a.span.conductorType ? p.a.span.id : p.b.span.id;
              const lowerId = upperId === p.a.span.id ? p.b.span.id : p.a.span.id;
              return {
                upperId, lowerId, station: p.station, upperY: p.upperY, lowerY: p.lowerY,
                clearance: p.clearance, required: p.required, pass: p.pass,
              };
            })
          : [],
        plan: {
          show: showPlan,
          fraction: planFraction,
          lat: sortedPoles.map((p) => p.layoutZ_ft ?? 0),
          mapImage: planMapOn ? planMapImg : null,
        },
      });


      toast.success("Profile sheet PDF exported");
    } catch (err) {
      toast.error(`Export failed: ${(err as Error).message}`);
    }
  };

  const updateGrid = (patch: Partial<GridConfig>) => {
    setGrid({ ...activeGrid, ...patch });
    setGridDirty(true);
  };

  if (route.issue) return <div className="p-6 text-sm text-muted-foreground">{route.issue}</div>;

  return (
    <div className="flex flex-col h-full bg-background">
      {/* Toolbar */}
      <div className="flex flex-wrap items-center gap-2 border-b border-border px-3 py-2 bg-surface text-xs">
        <div className="flex items-center gap-1">
          <label className="text-muted-foreground">V:</label>
          <NumInput value={activeGrid.vMin} onChange={(v) => updateGrid({ vMin: v })} w={60} />
          <span>—</span>
          <NumInput value={activeGrid.vMax} onChange={(v) => updateGrid({ vMax: v })} w={60} />
          <span>Δ</span>
          <NumInput value={activeGrid.vInterval} onChange={(v) => updateGrid({ vInterval: Math.max(1, v) })} w={45} />
        </div>
        <div className="flex items-center gap-1">
          <label className="text-muted-foreground">H:</label>
          <NumInput value={activeGrid.hMin} onChange={(v) => updateGrid({ hMin: v })} w={60} />
          <span>—</span>
          <NumInput value={activeGrid.hMax} onChange={(v) => updateGrid({ hMax: v })} w={60} />
          <span>Δ</span>
          <NumInput value={activeGrid.hInterval} onChange={(v) => updateGrid({ hInterval: Math.max(1, v) })} w={45} />
        </div>
        <button
          onClick={() => { setGrid(null); setGridDirty(false); }}
          className="px-2 py-1 rounded border border-border hover:bg-accent"
        >Auto</button>

        <div className="w-px h-5 bg-border mx-1" />

        {/* Scale: auto-fit to project area, or manual engineering scale */}
        <label className="text-muted-foreground">Scale:</label>
        <select
          value={scaleMode}
          onChange={(e) => { setScaleMode(e.target.value as "auto" | "manual"); setGrid(null); setGridDirty(false); }}
          className="border border-border rounded px-1.5 py-0.5 bg-background"
        >
          <option value="auto">Auto (fit project area)</option>
          <option value="manual">Manual (ft per inch)</option>
        </select>
        {scaleMode === "manual" && (
          <>
            <span>H 1&quot;=</span>
            <NumInput value={hScaleFtPerIn} onChange={(v) => { setHScaleFtPerIn(Math.max(1, v)); setGridDirty(false); }} w={55} />
            <span>V 1&quot;=</span>
            <NumInput value={vScaleFtPerIn} onChange={(v) => { setVScaleFtPerIn(Math.max(1, v)); setGridDirty(false); }} w={55} />
          </>
        )}
        <span className="text-muted-foreground tabular-nums">
          H 1&quot;={Math.round(effScale.h)}′ · V 1&quot;={Math.round(effScale.v)}′
        </span>

        <div className="w-px h-5 bg-border mx-1" />

        <label className="inline-flex items-center gap-1" title="Split sheet: plan view on top, profile view below">
          <input type="checkbox" checked={showPlan} onChange={(e) => setShowPlan(e.target.checked)} />
          Plan view
        </label>
        {showPlan && (
          <>
            <input
              type="range" min={15} max={60} value={Math.round(planFraction * 100)}
              onChange={(e) => setPlanFraction(+e.target.value / 100)}
              className="w-24" title="Plan view height (% of sheet)"
            />
            <button
              onClick={() => setPlanMapOn((v) => !v)}
              className={`px-2 py-1 rounded border ${planMapOn ? "border-primary bg-primary/10 text-primary" : "border-border"}`}
              title="Show Google imagery behind the plan view (also embedded in the PDF)"
            >Map {planMapOn ? "ON" : "OFF"}</button>
            {planMapOn && (
              <select
                value={planMapType}
                onChange={(e) => setPlanMapType(e.target.value as typeof planMapType)}
                className="border border-border rounded px-1.5 py-0.5 bg-background"
              >
                <option value="hybrid">Hybrid</option>
                <option value="satellite">Satellite</option>
                <option value="roadmap">Roadmap</option>
              </select>
            )}
            {planMapOn && planMapBusy && <span className="text-muted-foreground">loading map…</span>}
          </>
        )}

        <div className="w-px h-5 bg-border mx-1" />

        <label className="text-muted-foreground">Surface:</label>
        <select
          value={surface}
          onChange={(e) => setSurface(e.target.value as ClearanceSurface)}
          className="border border-border rounded px-1.5 py-0.5 bg-background"
        >
          <option value="road_truck">Road (Truck)</option>
          <option value="residential_drive">Residential Drive</option>
          <option value="pedestrian">Pedestrian</option>
          <option value="fields">Fields</option>
          <option value="railroad">Railroad</option>
          <option value="water_no_sail">Water (no sail)</option>
          <option value="oversize_vehicle">Oversize Vehicle</option>
        </select>

        <label className="text-muted-foreground ml-2">Clearances:</label>
        <select
          value={clearanceMode}
          onChange={(e) => setClearanceMode(e.target.value as ClearanceMode)}
          className="border border-border rounded px-1.5 py-0.5 bg-background"
          title="Only the selected clearance type is drawn — on screen and in the PDF"
        >
          {(Object.keys(CLEARANCE_MODE_LABEL) as ClearanceMode[]).map((m) => (
            <option key={m} value={m}>{CLEARANCE_MODE_LABEL[m]}</option>
          ))}
        </select>

        <label className="text-muted-foreground ml-2">Units:</label>
        <select
          value={unitFmt.system}
          onChange={(e) => setUnitFmt((f) => ({ ...f, system: e.target.value as UnitSystem }))}
          className="border border-border rounded px-1.5 py-0.5 bg-background"
          title="Display units for clearance text on the sheet and in the PDF"
        >
          {(Object.keys(UNIT_SYSTEM_LABEL) as UnitSystem[]).map((u) => (
            <option key={u} value={u}>{UNIT_SYSTEM_LABEL[u]}</option>
          ))}
        </select>

        <label className="text-muted-foreground">Decimals:</label>
        <select
          value={unitFmt.decimals}
          onChange={(e) => setUnitFmt((f) => ({ ...f, decimals: Number(e.target.value) }))}
          className="border border-border rounded px-1.5 py-0.5 bg-background"
          title="Decimal places used for clearance values"
        >
          {[0, 1, 2, 3].map((d) => <option key={d} value={d}>{d}</option>)}
        </select>

        <label className="inline-flex items-center gap-1" title="Append the margin against the NESC requirement, e.g. (+1.20′)">
          <input
            type="checkbox"
            checked={unitFmt.showTolerance}
            onChange={(e) => setUnitFmt((f) => ({ ...f, showTolerance: e.target.checked }))}
          />
          <span>Tolerance</span>
        </label>


        <div className="w-px h-5 bg-border mx-1" />

        {(["primary","secondary","neutral","communication","transmission"] as ConductorClass[]).map((c) => (
          <label key={c} className="inline-flex items-center gap-1">
            <input
              type="checkbox"
              checked={showConductors[c]}
              onChange={(e) => setShowConductors((prev) => ({ ...prev, [c]: e.target.checked }))}
            />
            <span className="capitalize">{c}</span>
          </label>
        ))}

        <div className="w-px h-5 bg-border mx-1" />

        <button
          onClick={() => { setPickMode((v) => !v); setPickAt(null); }}
          className={`inline-flex items-center gap-1 px-2 py-1 rounded border ${pickMode ? "border-primary bg-primary/10 text-primary" : "border-border"}`}
          title="Click a spot on the profile, then choose cable → ground or cable → cable. Only your picks are drawn and exported."
        >
          🎯 {pickMode ? "Picking — click sheet" : "Pick clearance"}
        </button>
        {picks.length > 0 && (
          <button
            onClick={() => setPicks([])}
            className="inline-flex items-center gap-1 px-2 py-1 rounded border border-border hover:bg-accent"
          ><Trash2 className="w-3 h-3" />Clear picks ({picks.length})</button>
        )}



        <button
          onClick={() => { setMeasureMode((v) => !v); if (measureMode) setMeasurePoint(null); }}
          className={`inline-flex items-center gap-1 px-2 py-1 rounded border ${measureMode ? "border-primary bg-primary/10 text-primary" : "border-border"}`}
          title="Click anywhere on the profile to measure clearances at that exact station"
        >
          📏 {measureMode ? "Measuring — click sheet" : "Measure at point"}
        </button>
        {measurePoint && (
          <>
            <button
              onClick={() => {
                if (!measureStack) return;
                const rows = measureStack.rows.map((r) => ({
                  y: r.y,
                  kind: r.kind,
                  color: r.g.span.color || conductorColor(r.g.span.size),
                  label: r.kind.toUpperCase(),
                }));
                setPinnedDims((prev) => [...prev, {
                  id: crypto.randomUUID(),
                  station: measureStack.station,
                  ground: measureStack.ground,
                  rows,
                }]);
                toast.success(`Dimension pinned at STA ${measureStack.station.toFixed(2)}′`);
              }}
              className="px-2 py-1 rounded border border-primary bg-primary/10 text-primary hover:bg-primary/20"
              title="Pin the current dimension stack so it appears in the exported PDF"
            >📌 Pin dimension</button>
            <button
              onClick={() => setMeasurePoint(null)}
              className="px-2 py-1 rounded border border-border hover:bg-accent"
            >Clear</button>
          </>
        )}

        <button
          onClick={() => setAnnotMode((v) => !v)}
          className={`inline-flex items-center gap-1 px-2 py-1 rounded border ${annotMode ? "border-primary bg-primary/10 text-primary" : "border-border"}`}
        >
          <Edit3 className="w-3 h-3" />{annotMode ? "Click to annotate" : "Add annotation"}
        </button>
        {annotations.length > 0 && (
          <button
            onClick={() => setAnnotations([])}
            className="inline-flex items-center gap-1 px-2 py-1 rounded border border-border hover:bg-accent"
          ><Trash2 className="w-3 h-3" />Clear ({annotations.length})</button>
        )}


        <div className="ml-auto flex items-center gap-2">
          <div className="flex items-center gap-1 border border-border rounded px-1 py-0.5">
            <button onClick={zoomOut} className="p-1 hover:bg-accent rounded" title="Zoom out (Ctrl+scroll)"><ZoomOut className="w-3.5 h-3.5" /></button>
            <span className="text-[11px] tabular-nums w-10 text-center">{Math.round(zoom * 100)}%</span>
            <button onClick={zoomIn} className="p-1 hover:bg-accent rounded" title="Zoom in (Ctrl+scroll)"><ZoomIn className="w-3.5 h-3.5" /></button>
            <button onClick={zoomFit} className="p-1 hover:bg-accent rounded" title="Fit to view"><Maximize2 className="w-3.5 h-3.5" /></button>
          </div>
          <select
            value={paperSize}
            onChange={(e) => setPaperSize(e.target.value as PaperSize)}
            className="border border-border rounded px-1.5 py-0.5 bg-background"
          >
            {(["A4","A3","ANSI A","ANSI B","ANSI C","ANSI D","ANSI E","Arch D","Arch E"] as PaperSize[]).map((s) =>
              <option key={s} value={s}>{s}</option>)}
          </select>
          <select
            value={orientation}
            onChange={(e) => setOrientation(e.target.value as Orientation)}
            className="border border-border rounded px-1.5 py-0.5 bg-background"
          >
            <option value="landscape">Landscape</option>
            <option value="portrait">Portrait</option>
          </select>
          <button
            onClick={handleExport}
            className="inline-flex items-center gap-1.5 px-3 py-1 rounded bg-primary text-primary-foreground font-medium"
          ><Download className="w-3.5 h-3.5" />Export PDF</button>
        </div>
      </div>

      {/* Title block editor */}
      <div className="grid grid-cols-2 md:grid-cols-4 lg:grid-cols-7 gap-2 px-3 py-2 border-b border-border bg-surface/50 text-[11px]">
        {(Object.keys(titleBlock) as (keyof TitleBlock)[]).map((k) => (
          <label key={k} className="flex flex-col">
            <span className="text-muted-foreground capitalize">{k.replace(/([A-Z])/g, " $1")}</span>
            <input
              value={titleBlock[k]}
              onChange={(e) => setTitleBlock({ ...titleBlock, [k]: e.target.value })}
              className="border border-border rounded px-1.5 py-0.5 bg-background"
            />
          </label>
        ))}
      </div>

      {/* SVG canvas with zoom + pan (Ctrl+scroll = zoom, Alt/Middle-drag = pan) */}
      <div
        className="flex-1 overflow-auto bg-slate-100 p-4"
        onWheel={onWheelZoom}
        onMouseDown={onPanDown}
        onMouseMove={(e) => { onPanMove(e); onLabelDragMove(e); }}
        onMouseUp={() => { onPanUp(); endLabelDrag(); }}
        onMouseLeave={() => { onPanUp(); endLabelDrag(); }}
        style={{ cursor: panState.current ? "grabbing" : dragState.current ? "grabbing" : undefined }}
      >
        <div
          className="mx-auto bg-white shadow-lg"
          style={{
            width: `${zoom * 100}%`,
            maxWidth: "none",
            transform: `translate(${pan.x}px, ${pan.y}px)`,
            transformOrigin: "top left",
            transition: panState.current ? "none" : "transform 120ms ease-out",
          }}
        >
          <svg
            viewBox={`0 0 ${DRAW_W} ${DRAW_H}`}
            width="100%"
            style={{ background: style.background, cursor: annotMode ? "crosshair" : measureMode ? "crosshair" : "default", display: "block" }}
            onClick={handleSvgClick}
            xmlns="http://www.w3.org/2000/svg"
          >
            {/* ---- PLAN VIEW band (upper portion of the sheet) ---- */}
            {showPlan && (
              <g>
                {planMapOn && planMapImg && (
                  <image href={planMapImg} x={PADDING.left} y={planBand.y0}
                    width={plotW} height={PLAN_H} preserveAspectRatio="none" />
                )}
                <rect x={PADDING.left} y={planBand.y0} width={plotW} height={PLAN_H}
                  fill="none" stroke={style.axisText} strokeWidth={1.2} />

                {hLines.map((h) => (
                  <line key={`pg-${h}`} x1={xOf(h)} x2={xOf(h)} y1={planBand.y0} y2={planBand.y1}
                    stroke={style.gridMinor} strokeWidth={0.5} />
                ))}
                <rect x={PADDING.left + 6} y={planBand.y0 + 6} width={78} height={18} rx={2}
                  fill="#e5e7eb" stroke={style.axisText} strokeWidth={0.6} />
                <text x={PADDING.left + 45} y={planBand.y0 + 19} textAnchor="middle"
                  fontSize={style.textSize} fontFamily={style.font} fill={style.axisText} fontWeight="bold">
                  PLAN VIEW
                </text>
                {/* Spans (route) */}
                {spanGeoms.map((g) => {
                  if (!showConductors[g.span.conductorType]) return null;
                  const color = g.span.color || conductorColor(g.span.size);
                  return (
                    <line key={`ps-${g.span.id}`}
                      x1={xOf(g.stationFrom)} y1={planBand.yOfLat(sortedPoles[g.fromIdx]?.layoutZ_ft ?? 0)}
                      x2={xOf(g.stationTo)} y2={planBand.yOfLat(sortedPoles[g.toIdx]?.layoutZ_ft ?? 0)}
                      stroke={color} strokeWidth={style.lineWidth} />
                  );
                })}
                {/* Poles */}
                {sortedPoles.map((p, i) => {
                  const cx = xOf(stations[i]);
                  const cy = planBand.yOfLat(p.layoutZ_ft ?? 0);
                  return (
                    <g key={`pp-${p.id}`}>
                      <circle cx={cx} cy={cy} r={4} fill={style.poleColor} />
                      <circle cx={cx} cy={cy} r={7} fill="none" stroke={style.poleColor} strokeWidth={0.6} />
                      <text x={cx + 9} y={cy - 5} fontSize={style.textSize - 1}
                        fontFamily={style.font} fill={style.axisText} fontWeight="bold">
                        {p.label || `P${i + 1}`}
                      </text>
                      <text x={cx + 9} y={cy + 8} fontSize={style.textSize - 2}
                        fontFamily={style.font} fill={style.axisText}>
                        STA {stations[i].toFixed(2)}
                      </text>
                    </g>
                  );
                })}
                {/* Scale bar + note */}
                {(() => {
                  const ftPerPx = (activeGrid.hMax - activeGrid.hMin) / plotW;
                  const barPx = activeGrid.hInterval / ftPerPx;
                  const bx = PADDING.left + 12, by = planBand.y1 - 16;
                  return (
                    <g>
                      <line x1={bx} x2={bx + barPx} y1={by} y2={by} stroke={style.axisText} strokeWidth={1.2} />
                      <line x1={bx} x2={bx} y1={by - 4} y2={by + 4} stroke={style.axisText} strokeWidth={1.2} />
                      <line x1={bx + barPx} x2={bx + barPx} y1={by - 4} y2={by + 4} stroke={style.axisText} strokeWidth={1.2} />
                      <text x={bx + barPx + 6} y={by + 4} fontSize={style.textSize - 1}
                        fontFamily={style.font} fill={style.axisText}>
                        {activeGrid.hInterval} ft {planBand.trueScale ? "(true scale)" : "(lateral exaggerated)"}
                      </text>
                    </g>
                  );
                })()}
                {/* North arrow */}
                <g>
                  <line x1={PADDING.left + plotW - 30} y1={planBand.y0 + 40} x2={PADDING.left + plotW - 30} y2={planBand.y0 + 14}
                    stroke={style.axisText} strokeWidth={1.2} />
                  <polygon points={`${PADDING.left + plotW - 30},${planBand.y0 + 10} ${PADDING.left + plotW - 35},${planBand.y0 + 22} ${PADDING.left + plotW - 25},${planBand.y0 + 22}`}
                    fill={style.axisText} />
                  <text x={PADDING.left + plotW - 30} y={planBand.y0 + 52} textAnchor="middle"
                    fontSize={style.textSize - 1} fontFamily={style.font} fill={style.axisText}>N</text>
                </g>
              </g>
            )}

            {/* Frame */}
            <rect x={PADDING.left} y={PADDING.top} width={plotW} height={plotH}
              fill="none" stroke={style.axisText} strokeWidth={1.2} />
            <rect x={PADDING.left + 6} y={PADDING.top + 6} width={92} height={18} rx={2}
              fill="#e5e7eb" stroke={style.axisText} strokeWidth={0.6} />
            <text x={PADDING.left + 52} y={PADDING.top + 19} textAnchor="middle"
              fontSize={style.textSize} fontFamily={style.font} fill={style.axisText} fontWeight="bold">
              PROFILE VIEW
            </text>



            {/* Minor grid */}
            {vLines.slice(0, -1).map((v, i) => {
              const next = vLines[i + 1];
              const div = activeGrid.minorDivisions;
              return Array.from({ length: div - 1 }).map((_, k) => {
                const yv = v + ((next - v) * (k + 1)) / div;
                return (
                  <line key={`vm-${i}-${k}`} x1={PADDING.left} x2={PADDING.left + plotW}
                    y1={yOf(yv)} y2={yOf(yv)} stroke={style.gridMinor} strokeWidth={0.4} />
                );
              });
            })}
            {hLines.slice(0, -1).map((h, i) => {
              const next = hLines[i + 1];
              const div = activeGrid.minorDivisions;
              return Array.from({ length: div - 1 }).map((_, k) => {
                const xv = h + ((next - h) * (k + 1)) / div;
                return (
                  <line key={`hm-${i}-${k}`} y1={PADDING.top} y2={PADDING.top + plotH}
                    x1={xOf(xv)} x2={xOf(xv)} stroke={style.gridMinor} strokeWidth={0.4} />
                );
              });
            })}

            {/* Major grid + dual elevation labels */}
            {vLines.map((v) => (
              <g key={`v-${v}`}>
                <line x1={PADDING.left} x2={PADDING.left + plotW}
                  y1={yOf(v)} y2={yOf(v)} stroke={style.gridMajor} strokeWidth={0.7} />
                <text x={PADDING.left - 6} y={yOf(v) + 3} textAnchor="end"
                  fontSize={style.textSize} fontFamily={style.font} fill={style.axisText}>{v}</text>
                <text x={PADDING.left + plotW + 6} y={yOf(v) + 3} textAnchor="start"
                  fontSize={style.textSize} fontFamily={style.font} fill={style.axisText}>{v}</text>
              </g>
            ))}
            {/* Station scale */}
            {hLines.map((h) => (
              <g key={`h-${h}`}>
                <line y1={PADDING.top} y2={PADDING.top + plotH}
                  x1={xOf(h)} x2={xOf(h)} stroke={style.gridMajor} strokeWidth={0.7} />
                <text x={xOf(h)} y={PADDING.top + plotH + 14} textAnchor="middle"
                  fontSize={style.textSize} fontFamily={style.font} fill={style.axisText}>{h}</text>
              </g>
            ))}

            {/* Axis labels */}
            <text x={16} y={PADDING.top + plotH / 2} transform={`rotate(-90 16,${PADDING.top + plotH / 2})`}
              textAnchor="middle" fontSize={style.textSize + 1} fontFamily={style.font} fill={style.axisText}>
              ELEVATION (FT)
            </text>
            <text x={DRAW_W - 16} y={PADDING.top + plotH / 2} transform={`rotate(90 ${DRAW_W - 16},${PADDING.top + plotH / 2})`}
              textAnchor="middle" fontSize={style.textSize + 1} fontFamily={style.font} fill={style.axisText}>
              ELEVATION (FT)
            </text>
            <text x={PADDING.left + plotW / 2} y={DRAW_H - 20} textAnchor="middle"
              fontSize={style.textSize + 1} fontFamily={style.font} fill={style.axisText}>
              STATION (FT)
            </text>

            {/* Ground profile */}
            {sortedPoles.length >= 2 && (
              <polyline
                fill="none" stroke={style.ground} strokeWidth={style.lineWidth + 0.4}
                points={sortedPoles.map((p, i) =>
                  `${xOf(stations[i])},${yOf(p.groundElevation_ft ?? 0)}`).join(" ")}
              />
            )}

            {/* Poles */}
            {sortedPoles.map((p, i) => {
              const st = stations[i];
              const gnd = p.groundElevation_ft ?? 0;
              const top = gnd + aboveGroundHeight(p);
              const embedBottom = gnd - embedDepth(p);
              const lbl = labelById.get(`pole:${p.id}`);
              return (
                <g key={p.id}>
                  <line x1={xOf(st)} x2={xOf(st)} y1={yOf(gnd)} y2={yOf(top)}
                    stroke={style.poleColor} strokeWidth={style.poleWidth} />
                  {embedDepth(p) > 0 && (
                    <line x1={xOf(st)} x2={xOf(st)} y1={yOf(gnd)} y2={yOf(embedBottom)}
                      stroke={style.poleColor} strokeWidth={style.poleWidth} strokeDasharray="3 2" opacity={0.6} />
                  )}
                  <line x1={xOf(st) - 8} x2={xOf(st) + 8} y1={yOf(gnd)} y2={yOf(gnd)}
                    stroke={style.poleColor} strokeWidth={style.poleWidth} />
                  <text x={xOf(st) + 4} y={yOf(top) - 4} fontSize={style.textSize - 1}
                    fontFamily={style.font} fill={style.axisText}>PI 0°00'00"</text>
                  {lbl && (
                    <PoleCallout p={p} station={st} anchorX={lbl.anchorX} anchorY={lbl.anchorY}
                      boxX={lbl.finalX} boxY={lbl.finalY} moved={lbl.moved}
                      style={style} index={i}
                      onDragStart={startLabelDrag(`pole:${p.id}`)} />
                  )}
                </g>
              );
            })}

            {/* Span length dimensions */}
            {sortedPoles.map((_, i) => {
              if (i === 0) return null;
              const st0 = stations[i - 1], st1 = stations[i];
              const midX = xOf((st0 + st1) / 2);
              return (
                <text key={`sl-${i}`} x={midX} y={PADDING.top + 20} textAnchor="middle"
                  fontSize={style.textSize} fontFamily={style.font}
                  fill={style.axisText} fontWeight="bold">
                  {(st1 - st0).toFixed(2)}
                </text>
              );
            })}

            {/* Conductor sag curves */}
            {spanGeoms.map((g) => {
              if (!showConductors[g.span.conductorType]) return null;
              const color = g.span.color || conductorColor(g.span.size);
              const N = 30;
              const pts: string[] = [];
              for (let k = 0; k <= N; k++) {
                const t = k / N;
                const chord = g.attachFromY + (g.attachToY - g.attachFromY) * t;
                const y = chord - sagAt(t, g.span.sag_ft);
                const st = g.stationFrom + (g.stationTo - g.stationFrom) * t;
                pts.push(`${xOf(st)},${yOf(y)}`);
              }
              return (
                <polyline key={g.span.id} fill="none" stroke={color}
                  strokeWidth={style.lineWidth} points={pts.join(" ")} />
              );
            })}

            {/* Cable → ground clearances (only when selected) */}
            {showGroundClr && spanGeoms.map((g) => {
              const color = statusColor(g.status);
              const lbl = labelById.get(`clr:${g.span.id}`);
              if (!lbl) return null;
              const ax = lbl.anchorX, ay = lbl.anchorY;
              const bx = lbl.finalX, by = lbl.finalY;
              const bw = lbl.width, bh = lbl.height;
              const leaderX = Math.max(bx + 8, Math.min(bx + bw - 8, ax));
              const leaderY = by + (ay < by ? 0 : bh);
              return (
                <g key={`c-${g.span.id}`} onMouseDown={startLabelDrag(`clr:${g.span.id}`)}
                   style={{ cursor: "move" }}>
                  <line x1={ax} x2={ax} y1={yOf(g.lowestY)} y2={yOf(g.groundAtLowest)}
                    stroke={color} strokeWidth={0.8} strokeDasharray="3,3" />
                  <circle cx={ax} cy={ay} r={2.5} fill={color} />
                  {lbl.moved && (
                    <line x1={ax} y1={ay} x2={leaderX} y2={leaderY}
                      stroke={color} strokeWidth={0.5} strokeDasharray="2,2" />
                  )}
                  <rect x={bx} y={by} width={bw} height={bh} rx={3}
                    fill="#ffffff" stroke={color} strokeWidth={0.8} />
                  <text x={bx + bw / 2} y={by + bh / 2 + 4} textAnchor="middle"
                    fontSize={style.textSize} fontFamily={style.font} fill={color} fontWeight="bold">
                    {nameOf(g.span.id)} → GND {formatClearanceMaybe(g.clearance, g.required, unitFmt)}
                  </text>
                </g>
              );
            })}

            {/* Cable → cable vertical clearances (only when selected) */}
            {showCableClr && cablePairs.map((p, i) => {
              const color = p.required == null ? "#6b7280" : p.pass ? "#065f46" : "#b91c1c";
              const xm = xOf(p.station);
              const yU = yOf(p.upperY), yL = yOf(p.lowerY);
              const upperId = p.upperKind === p.a.span.conductorType && p.upperY >= p.lowerY ? p.a.span.id : p.b.span.id;
              const lowerId = upperId === p.a.span.id ? p.b.span.id : p.a.span.id;
              return (
                <g key={`cc-${i}`} pointerEvents="none">
                  <line x1={xm} x2={xm} y1={yU} y2={yL} stroke={color} strokeWidth={1} />
                  <line x1={xm - 5} x2={xm + 5} y1={yU} y2={yU} stroke={color} strokeWidth={1} />
                  <line x1={xm - 5} x2={xm + 5} y1={yL} y2={yL} stroke={color} strokeWidth={1} />
                  <text x={xm + 8} y={(yU + yL) / 2 + 4}
                    fontSize={style.textSize} fontFamily={style.font} fill={color} fontWeight="bold">
                    {nameOf(upperId)} → {nameOf(lowerId)} {formatClearanceMaybe(p.clearance, p.required, unitFmt)}
                  </text>
                </g>
              );
            })}

            {/* User-picked clearances — the only ones drawn and exported */}
            {picks.map((pk) => {
              const color = pk.pass ? "#065f46" : "#b91c1c";
              const xm = xOf(pk.station);
              const yU = yOf(pk.upperY), yL = yOf(pk.lowerY);
              const text = pk.label ?? defaultPickLabel(pk, unitFmt);
              return (
                <g key={pk.id}
                   onDoubleClick={(e) => { e.stopPropagation(); setEditingPickId(pk.id); }}
                   style={{ cursor: "pointer" }}>
                  <title>Double-click to edit text</title>
                  {/* Dimension line with arrowheads at both ends */}
                  <line x1={xm} x2={xm} y1={yU} y2={yL} stroke={color} strokeWidth={1.4} />
                  <polygon points={`${xm},${yU} ${xm - 3.5},${yU + 9} ${xm + 3.5},${yU + 9}`} fill={color} />
                  <polygon points={`${xm},${yL} ${xm - 3.5},${yL - 9} ${xm + 3.5},${yL - 9}`} fill={color} />
                  {/* Extension (witness) lines */}
                  <line x1={xm - 8} x2={xm + 8} y1={yU} y2={yU} stroke={color} strokeWidth={0.8} />
                  <line x1={xm - 8} x2={xm + 8} y1={yL} y2={yL} stroke={color} strokeWidth={0.8} />
                  <text x={xm + 11} y={(yU + yL) / 2 + 4} fontSize={style.textSize}
                    fontFamily={style.font} fill={color} fontWeight="bold">
                    {text}
                  </text>
                </g>
              );
            })}


            {/* Marker for the station awaiting a clearance-type choice */}
            {pickOptions && (
              <line x1={xOf(pickOptions.station)} x2={xOf(pickOptions.station)}
                y1={PADDING.top} y2={PADDING.top + plotH}
                stroke="#0ea5e9" strokeWidth={1} strokeDasharray="4,3" pointerEvents="none" />
            )}


            {/* Annotations */}
            {annotations.map((a) => (
              <g key={a.id}>
                <circle cx={xOf(a.x)} cy={yOf(a.y)} r={3} fill={a.color ?? "#dc2626"} />
                <text x={xOf(a.x) + 6} y={yOf(a.y) - 4} fontSize={style.textSize}
                  fontFamily={style.font} fill={a.color ?? "#dc2626"}>{a.text}</text>
              </g>
            ))}

            {/* Click-to-measure vertical dimension stack at the exact station */}
            {measureStack && measureStack.rows.length > 0 && (() => {
              const xm = xOf(measureStack.station);
              const yg = yOf(measureStack.ground);
              const items = [
                ...measureStack.rows.map((r) => ({
                  y: r.y, label: r.kind.toUpperCase(),
                  color: r.g.span.color || conductorColor(r.g.span.size),
                })),
                { y: measureStack.ground, label: "GROUND", color: "#78350f" },
              ];
              return (
                <g pointerEvents="none">
                  <line x1={xm} x2={xm} y1={PADDING.top} y2={yg}
                    stroke="#0ea5e9" strokeWidth={1.2} strokeDasharray="4,3" />
                  {items.map((it, k) => (
                    <g key={k}>
                      <circle cx={xm} cy={yOf(it.y)} r={3.5} fill={it.color} stroke="#0f172a" strokeWidth={0.6} />
                      <text x={xm + 8} y={yOf(it.y) + 3} fontSize={style.textSize}
                        fontFamily={style.font} fill="#0f172a" fontWeight="bold">
                        {it.label} {it.y.toFixed(2)}′
                      </text>
                    </g>
                  ))}
                  {items.slice(0, -1).map((it, k) => {
                    const next = items[k + 1];
                    const dy = it.y - next.y;
                    const midY = (yOf(it.y) + yOf(next.y)) / 2;
                    return (
                      <g key={`dim-${k}`}>
                        <line x1={xm - 28} x2={xm - 28} y1={yOf(it.y)} y2={yOf(next.y)} stroke="#0ea5e9" strokeWidth={1} />
                        <line x1={xm - 32} x2={xm - 24} y1={yOf(it.y)} y2={yOf(it.y)} stroke="#0ea5e9" strokeWidth={1} />
                        <line x1={xm - 32} x2={xm - 24} y1={yOf(next.y)} y2={yOf(next.y)} stroke="#0ea5e9" strokeWidth={1} />
                        <rect x={xm - 78} y={midY - 8} width={50} height={16} fill="#ffffff" stroke="#0ea5e9" strokeWidth={0.6} rx={2} />
                        <text x={xm - 53} y={midY + 4} textAnchor="middle"
                          fontSize={style.textSize - 1} fontFamily={style.font} fill="#0369a1" fontWeight="bold">
                          {dy.toFixed(2)}′
                        </text>
                      </g>
                    );
                  })}
                  <text x={xm} y={PADDING.top - 6} textAnchor="middle"
                    fontSize={style.textSize} fontFamily={style.font} fill="#0369a1" fontWeight="bold">
                    STA {measureStack.station.toFixed(2)}′
                  </text>
                </g>
              );
            })()}

            {/* Pinned dimensions — persist across measurement picks and get
                embedded verbatim into the exported PDF. */}
            {pinnedDims.map((pd) => {

              const xm = xOf(pd.station);
              const yg = yOf(pd.ground);
              const items = [
                ...pd.rows.map((r) => ({ y: r.y, label: r.label, color: r.color })),
                { y: pd.ground, label: "GROUND", color: "#78350f" },
              ];
              return (
                <g key={pd.id} pointerEvents="none">
                  <line x1={xm} x2={xm} y1={PADDING.top} y2={yg}
                    stroke="#059669" strokeWidth={1} strokeDasharray="4,3" />
                  {items.map((it, k) => (
                    <g key={k}>
                      <circle cx={xm} cy={yOf(it.y)} r={3} fill={it.color} stroke="#065f46" strokeWidth={0.6} />
                      <text x={xm + 8} y={yOf(it.y) + 3} fontSize={style.textSize - 1}
                        fontFamily={style.font} fill="#064e3b" fontWeight="bold">
                        {it.label} {it.y.toFixed(2)}′
                      </text>
                    </g>
                  ))}
                  {items.slice(0, -1).map((it, k) => {
                    const next = items[k + 1];
                    const dy = it.y - next.y;
                    const midY = (yOf(it.y) + yOf(next.y)) / 2;
                    return (
                      <g key={`pdim-${k}`}>
                        <line x1={xm - 28} x2={xm - 28} y1={yOf(it.y)} y2={yOf(next.y)} stroke="#059669" strokeWidth={1} />
                        <line x1={xm - 32} x2={xm - 24} y1={yOf(it.y)} y2={yOf(it.y)} stroke="#059669" strokeWidth={1} />
                        <line x1={xm - 32} x2={xm - 24} y1={yOf(next.y)} y2={yOf(next.y)} stroke="#059669" strokeWidth={1} />
                        <rect x={xm - 78} y={midY - 8} width={50} height={16} fill="#ffffff" stroke="#059669" strokeWidth={0.6} rx={2} />
                        <text x={xm - 53} y={midY + 4} textAnchor="middle"
                          fontSize={style.textSize - 1} fontFamily={style.font} fill="#065f46" fontWeight="bold">
                          {dy.toFixed(2)}′
                        </text>
                      </g>
                    );
                  })}
                  <text x={xm} y={PADDING.top - 6} textAnchor="middle"
                    fontSize={style.textSize} fontFamily={style.font} fill="#065f46" fontWeight="bold">
                    📌 STA {pd.station.toFixed(2)}′
                  </text>
                </g>
              );
            })}
          </svg>
        </div>

        {/* Clearance type chooser — appears after clicking a spot on the sheet */}
        {pickOptions && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
               onClick={() => setPickAt(null)}>
            <div className="w-full max-w-md rounded-lg border border-border bg-background p-4 text-xs shadow-xl"
                 onClick={(e) => e.stopPropagation()}>
              <div className="mb-2 text-sm font-semibold">
                Clearance at STA {pickOptions.station.toFixed(2)}′
              </div>
              {pickOptions.rows.length === 0 ? (
                <div className="text-muted-foreground">No conductor crosses this station.</div>
              ) : (
                <>
                  <div className="mb-1 font-medium text-muted-foreground">Cable → Ground</div>
                  <div className="mb-3 space-y-1">
                    {pickOptions.groundOpts.map((o) => (
                      <button
                        key={`g-${o.row.g.span.id}`}
                        onClick={() => addPick({
                          type: "ground",
                          station: pickOptions.station,
                          upperY: o.row.y, lowerY: pickOptions.ground,
                          upperLabel: nameOf(o.row.g.span.id), lowerLabel: "GND",
                          clearance: o.clearance, required: o.required, pass: o.pass,
                        })}
                        className="flex w-full items-center justify-between rounded border border-border px-2 py-1 hover:bg-accent"
                      >
                        <span>{nameOf(o.row.g.span.id)} → Ground</span>
                        <span className={o.required == null ? "text-gray-600 font-semibold" : o.pass ? "text-emerald-600 font-semibold" : "text-red-600 font-semibold"}>
                          {formatClearanceMaybe(o.clearance, o.required, unitFmt)}
                          {o.required != null && ` / req ${formatLength(o.required, unitFmt)}`}
                        </span>
                      </button>
                    ))}
                  </div>
                  <div className="mb-1 font-medium text-muted-foreground">Cable → Cable</div>
                  <div className="max-h-52 space-y-1 overflow-auto">
                    {pickOptions.pairOpts.length === 0 ? (
                      <div className="text-muted-foreground">Only one cable at this station.</div>
                    ) : pickOptions.pairOpts.map((o, i) => (
                      <button
                        key={`p-${i}`}
                        onClick={() => addPick({
                          type: "cable",
                          station: pickOptions.station,
                          upperY: o.upper.y, lowerY: o.lower.y,
                          upperLabel: nameOf(o.upper.g.span.id), lowerLabel: nameOf(o.lower.g.span.id),
                          clearance: o.clearance, required: o.required, pass: o.pass,
                        })}
                        className="flex w-full items-center justify-between rounded border border-border px-2 py-1 hover:bg-accent"
                      >
                        <span>{nameOf(o.upper.g.span.id)} → {nameOf(o.lower.g.span.id)}</span>
                        <span className={o.required == null ? "text-gray-600 font-semibold" : o.pass ? "text-emerald-600 font-semibold" : "text-red-600 font-semibold"}>
                          {formatClearanceMaybe(o.clearance, o.required, unitFmt)}
                          {o.required != null && ` / req ${formatLength(o.required, unitFmt)}`}
                        </span>
                      </button>
                    ))}
                  </div>
                </>
              )}
              <div className="mt-3 text-right">
                <button onClick={() => setPickAt(null)}
                  className="rounded border border-border px-2 py-1 hover:bg-accent">Cancel</button>
              </div>
            </div>
          </div>
        )}

        {/* Picked clearances list — only these go into the PDF */}
        {picks.length > 0 && (
          <div className="mx-auto max-w-6xl mt-3 rounded border border-sky-300 bg-sky-50 px-3 py-2 text-xs text-sky-900">
            <div className="mb-1 font-semibold">Picked clearances ({picks.length}) — only these are exported (double-click a label on the sheet to edit it)</div>
            <ul className="space-y-1">
              {picks.map((pk, i) => (
                <li key={pk.id} className="flex items-center justify-between gap-2 rounded bg-white/60 px-2 py-1">
                  <span className="tabular-nums shrink-0">
                    <span className="font-semibold">#{i + 1}</span> STA {pk.station.toFixed(2)}′ · {formatClearanceMaybe(pk.clearance, pk.required, unitFmt)}
                    <span className={pk.required == null ? " text-gray-700 font-semibold" : pk.pass ? " text-emerald-700 font-semibold" : " text-red-700 font-semibold"}> {pk.required == null ? "REVIEW" : pk.pass ? "PASS" : "FAIL"}</span>
                  </span>
                  <input
                    value={pk.label ?? defaultPickLabel(pk, unitFmt)}
                    autoFocus={editingPickId === pk.id}
                    onFocus={() => setEditingPickId(pk.id)}
                    onBlur={() => setEditingPickId(null)}
                    onChange={(e) => setPicks((prev) => prev.map((x) =>
                      x.id === pk.id ? { ...x, label: e.target.value } : x))}
                    className="flex-1 min-w-0 rounded border border-sky-300 bg-white px-1.5 py-0.5 text-xs"
                    placeholder="Clearance text"
                  />
                  <button title="Reset text"
                    onClick={() => setPicks((prev) => prev.map((x) => x.id === pk.id ? { ...x, label: undefined } : x))}
                    className="rounded border border-sky-400 px-1.5 py-0.5 hover:bg-sky-100">Reset</button>
                  <button onClick={() => setPicks((prev) => prev.filter((x) => x.id !== pk.id))}
                    className="inline-flex items-center gap-1 rounded border border-sky-400 px-1.5 py-0.5 hover:bg-sky-100">
                    <Trash2 className="w-3 h-3" />Remove
                  </button>
                </li>
              ))}

            </ul>
          </div>
        )}

        {/* Pinned dimensions manager — delete unwanted picks before export. */}

        {pinnedDims.length > 0 && (
          <div className="mx-auto max-w-6xl mt-3 rounded border border-emerald-300 bg-emerald-50 px-3 py-2 text-xs text-emerald-900">
            <div className="flex items-center justify-between mb-1">
              <div className="font-semibold">Pinned dimensions ({pinnedDims.length}) — all will be exported to the PDF</div>
              <button onClick={() => setPinnedDims([])}
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-emerald-400 hover:bg-emerald-100"
              ><Trash2 className="w-3 h-3" />Clear all</button>
            </div>
            <ul className="space-y-1">
              {pinnedDims.map((pd, i) => {
                const stack = pd.rows.map((r) => `${r.label} ${r.y.toFixed(2)}′`).join(" · ");
                return (
                  <li key={pd.id} className="flex items-center justify-between gap-2 bg-white/60 rounded px-2 py-1">
                    <span className="tabular-nums">
                      <span className="font-semibold">#{i + 1}</span> STA {pd.station.toFixed(2)}′ · GND {pd.ground.toFixed(2)}′ · {stack || "no conductor at station"}
                    </span>
                    <button
                      onClick={() => setPinnedDims((prev) => prev.filter((x) => x.id !== pd.id))}
                      className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded border border-emerald-400 hover:bg-emerald-100"
                      title="Remove this dimension from the export"
                    ><Trash2 className="w-3 h-3" />Remove</button>
                  </li>
                );
              })}
            </ul>
          </div>
        )}


        {orderIssues.length > 0 && (
          <div className="mx-auto max-w-6xl mt-3 rounded border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900">
            <div className="font-semibold">⚠ Vertical order warning</div>
            {orderIssues.map((m, i) => <div key={i}>{m}</div>)}
          </div>
        )}

        {/* Cable legend — one clean row, names match every clearance label */}
        <div className="mx-auto max-w-6xl mt-4 text-[11px]">
          <div className="text-muted-foreground mb-1.5">Cables (top → bottom)</div>
          <div className="flex flex-wrap gap-1.5">
            {[...spanGeoms]
              .sort((a, b) => Math.max(b.attachFromY, b.attachToY) - Math.max(a.attachFromY, a.attachToY))
              .map((g) => (
                <span key={g.span.id} className="inline-flex items-center gap-1.5 border border-border rounded-full px-2.5 py-0.5">
                  <span className="inline-block w-3 h-1.5 rounded-full" style={{ background: g.span.color || conductorColor(g.span.size) }} />
                  <span className="font-medium">{nameOf(g.span.id)}</span>
                  <span className="text-muted-foreground capitalize">{g.span.conductorType}</span>
                </span>
              ))}
          </div>
        </div>

        {/* Clearance results — exactly the selection made in the toolbar */}
        {clearanceMode !== "none" && (
          <div className="mx-auto max-w-6xl mt-4 text-[11px]">
            <div className="flex items-baseline justify-between mb-1.5">
              <span className="text-muted-foreground">
                Clearance results — {CLEARANCE_MODE_LABEL[clearanceMode]}
              </span>
              <span className="text-muted-foreground">
                {[...(showGroundClr ? spanGeoms.map((g) => g.status === "pass") : []),
                  ...(showCableClr ? cablePairs.map((p) => p.required != null && p.pass) : [])].filter(Boolean).length}
                {" "}of{" "}
                {(showGroundClr ? spanGeoms.length : 0) + (showCableClr ? cablePairs.length : 0)} pass
              </span>
            </div>
            <div className="overflow-hidden rounded-lg border border-border">
              <table className="w-full text-left tabular-nums">
                <thead className="bg-muted/60 text-muted-foreground">
                  <tr>
                    <th className="px-2.5 py-1.5 font-medium">Measurement</th>
                    <th className="px-2.5 py-1.5 font-medium text-right">Clearance</th>
                    <th className="px-2.5 py-1.5 font-medium text-right">Required</th>
                    <th className="px-2.5 py-1.5 font-medium text-right">Station</th>
                    <th className="px-2.5 py-1.5 font-medium text-right">Status</th>
                  </tr>
                </thead>
                <tbody>
                  {showGroundClr && spanGeoms.map((g) => (
                    <tr key={`gt-${g.span.id}`} className="border-t border-border">
                      <td className="px-2.5 py-1.5">{nameOf(g.span.id)} → Ground</td>
                      <td className="px-2.5 py-1.5 text-right font-semibold">{formatClearanceMaybe(g.clearance, g.required, unitFmt)}</td>
                      <td className="px-2.5 py-1.5 text-right text-muted-foreground">{g.required != null ? formatLength(g.required, unitFmt) : "—"}</td>
                      <td className="px-2.5 py-1.5 text-right text-muted-foreground">{g.lowestStation.toFixed(2)}′</td>
                      <td className={`px-2.5 py-1.5 text-right font-semibold ${g.status === "pass" ? "text-emerald-600" : g.status === "fail" ? "text-red-600" : g.status === "warn" ? "text-amber-600" : "text-gray-600"}`}>
                        {statusText(g.status)}
                      </td>
                    </tr>
                  ))}
                  {showCableClr && cablePairs.map((p, i) => {
                    const upperId = p.upperY >= p.lowerY && p.upperKind === p.a.span.conductorType ? p.a.span.id : p.b.span.id;
                    const lowerId = upperId === p.a.span.id ? p.b.span.id : p.a.span.id;
                    const status: ClearanceStatus = p.required == null ? "needs_review" : p.pass ? "pass" : "fail";
                    return (
                      <tr key={`ct-${i}`} className="border-t border-border">
                        <td className="px-2.5 py-1.5">{nameOf(upperId)} → {nameOf(lowerId)}</td>
                        <td className="px-2.5 py-1.5 text-right font-semibold">{formatClearanceMaybe(p.clearance, p.required, unitFmt)}</td>
                        <td className="px-2.5 py-1.5 text-right text-muted-foreground">{p.required != null ? formatLength(p.required, unitFmt) : "—"}</td>
                        <td className="px-2.5 py-1.5 text-right text-muted-foreground">{p.station.toFixed(2)}′</td>
                        <td className="px-2.5 py-1.5 text-right font-semibold" style={{ color: statusColor(status) }}>
                          {statusText(status)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        )}

      </div>

      {/* Label positions — editable X/Y offsets with drag support */}
      <details className="border-t border-border bg-surface px-3 py-2 text-[11px]">
        <summary className="cursor-pointer text-muted-foreground inline-flex items-center gap-1">
          <Move className="w-3 h-3" />Label positions (Shift+drag any label to reposition)
        </summary>
        <div className="mt-2 space-y-2">
          <div className="flex items-center gap-2">
            <button onClick={resetOffsets}
              className="px-2 py-1 rounded border border-border hover:bg-accent">
              Reset all offsets
            </button>
            <span className="text-muted-foreground">
              Smart layout auto-resolves overlaps; offsets nudge from the auto position.
            </span>
          </div>
          <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-2">
            {sortedPoles.map((p) => {
              const id = `pole:${p.id}`;
              const off = labelOffsets[id] ?? { dx: 0, dy: 0 };
              return (
                <div key={id} className="border border-border rounded px-2 py-1">
                  <div className="font-semibold">{p.label}</div>
                  <div className="flex items-center gap-1 mt-1">
                    <label className="text-muted-foreground">X</label>
                    <NumInput value={off.dx} onChange={(v) => setOffset(id, { dx: v })} w={55} />
                    <label className="text-muted-foreground">Y</label>
                    <NumInput value={off.dy} onChange={(v) => setOffset(id, { dy: v })} w={55} />
                    <button
                      onClick={() => setLabelOffsets((prev) => { const n = { ...prev }; delete n[id]; return n; })}
                      className="ml-auto text-muted-foreground hover:text-foreground"
                      title="Reset">↺</button>
                  </div>
                </div>
              );
            })}
            {spanGeoms.map((g, i) => {
              const id = `clr:${g.span.id}`;
              const off = labelOffsets[id] ?? { dx: 0, dy: 0 };
              return (
                <div key={id} className="border border-border rounded px-2 py-1">
                  <div className="font-semibold capitalize">Clr #{i + 1} · {g.span.conductorType}</div>
                  <div className="flex items-center gap-1 mt-1">
                    <label className="text-muted-foreground">X</label>
                    <NumInput value={off.dx} onChange={(v) => setOffset(id, { dx: v })} w={55} />
                    <label className="text-muted-foreground">Y</label>
                    <NumInput value={off.dy} onChange={(v) => setOffset(id, { dy: v })} w={55} />
                    <button
                      onClick={() => setLabelOffsets((prev) => { const n = { ...prev }; delete n[id]; return n; })}
                      className="ml-auto text-muted-foreground hover:text-foreground"
                      title="Reset">↺</button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </details>

      {/* Style customization */}
      <details className="border-t border-border bg-surface px-3 py-2 text-[11px]">
        <summary className="cursor-pointer text-muted-foreground">Sheet customization</summary>
        <div className="grid grid-cols-2 md:grid-cols-4 lg:grid-cols-6 gap-2 mt-2">
          <ColorField label="Grid major" value={style.gridMajor} onChange={(v) => setStyle({ ...style, gridMajor: v })} />
          <ColorField label="Grid minor" value={style.gridMinor} onChange={(v) => setStyle({ ...style, gridMinor: v })} />
          <ColorField label="Ground" value={style.ground} onChange={(v) => setStyle({ ...style, ground: v })} />
          <ColorField label="Pole" value={style.poleColor} onChange={(v) => setStyle({ ...style, poleColor: v })} />
          <ColorField label="Background" value={style.background} onChange={(v) => setStyle({ ...style, background: v })} />
          <ColorField label="Text" value={style.axisText} onChange={(v) => setStyle({ ...style, axisText: v })} />
          <label className="flex flex-col">
            <span className="text-muted-foreground">Line thickness</span>
            <input type="number" step="0.1" value={style.lineWidth}
              onChange={(e) => setStyle({ ...style, lineWidth: +e.target.value })}
              className="border border-border rounded px-1.5 py-0.5 bg-background" />
          </label>
          <label className="flex flex-col">
            <span className="text-muted-foreground">Pole thickness</span>
            <input type="number" step="0.1" value={style.poleWidth}
              onChange={(e) => setStyle({ ...style, poleWidth: +e.target.value })}
              className="border border-border rounded px-1.5 py-0.5 bg-background" />
          </label>
          <label className="flex flex-col">
            <span className="text-muted-foreground">Text size</span>
            <input type="number" value={style.textSize}
              onChange={(e) => setStyle({ ...style, textSize: +e.target.value })}
              className="border border-border rounded px-1.5 py-0.5 bg-background" />
          </label>
          <label className="flex flex-col">
            <span className="text-muted-foreground">Font</span>
            <input value={style.font}
              onChange={(e) => setStyle({ ...style, font: e.target.value })}
              className="border border-border rounded px-1.5 py-0.5 bg-background" />
          </label>
          <label className="flex flex-col">
            <span className="text-muted-foreground">Minor divisions</span>
            <input type="number" min={1} max={10} value={activeGrid.minorDivisions}
              onChange={(e) => updateGrid({ minorDivisions: Math.max(1, +e.target.value) })}
              className="border border-border rounded px-1.5 py-0.5 bg-background" />
          </label>
          <button
            onClick={() => setStyle(DEFAULT_STYLE)}
            className="self-end px-2 py-1 rounded border border-border hover:bg-accent"
          ><Plus className="w-3 h-3 inline mr-1 rotate-45" />Reset styles</button>
        </div>
      </details>
    </div>
  );
}

// ---------- Sub-components ----------

function NumInput({ value, onChange, w = 60 }: { value: number; onChange: (v: number) => void; w?: number }) {
  return (
    <input
      type="number"
      value={value}
      onChange={(e) => onChange(+e.target.value)}
      style={{ width: w }}
      className="border border-border rounded px-1.5 py-0.5 bg-background text-right"
    />
  );
}

function ColorField({ label, value, onChange }: { label: string; value: string; onChange: (v: string) => void }) {
  return (
    <label className="flex flex-col">
      <span className="text-muted-foreground">{label}</span>
      <div className="flex items-center gap-1">
        <input type="color" value={value} onChange={(e) => onChange(e.target.value)}
          className="w-8 h-6 border border-border rounded" />
        <input value={value} onChange={(e) => onChange(e.target.value)}
          className="flex-1 border border-border rounded px-1.5 py-0.5 bg-background" />
      </div>
    </label>
  );
}

function PoleCallout({
  p, station, anchorX, anchorY, boxX, boxY, moved, style, index, onDragStart,
}: {
  p: PoleState; station: number;
  anchorX: number; anchorY: number;
  boxX: number; boxY: number; moved: boolean;
  style: StyleConfig; index: number;
  onDragStart?: (e: React.MouseEvent) => void;
}) {
  const lines = [
    `POLE #${index + 1} — ${p.label}`,
    `STRUCTURE: ${p.type.toUpperCase()} ${p.poleClass}`,
    `STATION = ${station.toFixed(2)}`,
    `TOTAL LENGTH = ${p.height_ft.toFixed(1)} ft`,
    `HT (GND-TOP) = ${aboveGroundHeight(p).toFixed(1)} ft`,
    `EMBED = ${embedDepth(p).toFixed(1)} ft`,
    `ELE = ${(p.groundElevation_ft ?? 0).toFixed(2)}`,
  ];
  const w = 150, h = 14 + lines.length * 12;
  const leaderX = Math.max(boxX + 8, Math.min(boxX + w - 8, anchorX));
  return (
    <g onMouseDown={onDragStart} style={{ cursor: "move" }}>
      {moved && (
        <line x1={anchorX} y1={anchorY} x2={leaderX} y2={boxY} stroke={style.axisText} strokeWidth={0.5} />
      )}
      <rect x={boxX} y={boxY} width={w} height={h}
        fill={style.calloutBg} stroke={style.axisText} strokeWidth={0.6} rx={2} />
      {lines.map((ln, i) => (
        <text key={i} x={boxX + 6} y={boxY + 12 + i * 12}
          fontSize={style.textSize - 1} fontFamily={style.font}
          fill={style.calloutText} fontWeight={i === 0 ? "bold" : "normal"}>{ln}</text>
      ))}
    </g>
  );
}

// Default vertical order (NESC-typical): primary highest, then secondary,
// communication, neutral at the bottom. Fractions of pole height above ground
// used when no explicit attachment of that class exists on the pole.
const DEFAULT_ATTACH_FRACTION: Record<ConductorClass, number> = {
  transmission: 0.98,
  primary:      0.94,
  secondary:    0.82,
  communication:0.70,
  neutral:      0.58,
};

function attachClassOf(a: PoleState["attachments"][number]): ConductorClass | null {
  const raw =
    (typeof a.props?.conductorClass === "string" && a.props.conductorClass) ||
    (typeof a.props?.boltClass === "string" && a.props.boltClass) ||
    (typeof a.props?.class === "string" && a.props.class) ||
    null;
  if (!raw) return null;
  const v = String(raw).toLowerCase();
  if (v.startsWith("prim")) return "primary";
  if (v.startsWith("sec"))  return "secondary";
  if (v.startsWith("neu"))  return "neutral";
  if (v.startsWith("com"))  return "communication";
  if (v.startsWith("tran")) return "transmission";
  return null;
}

// Resolve the elevation-above-ground of an attachment matching this conductor
// class. Falls back to the NESC-typical vertical order so a Primary span is
// always drawn higher than a Neutral span even without explicit attachments.
export function resolveAttachHeight(p: PoleState, kind: ConductorClass): number {
  const matching = p.attachments
    .filter((a) => a.kind === "insulator" || a.kind === "conductor" ||
                   a.kind === "bolt" || a.kind === "ringbolt")
    .filter((a) => attachClassOf(a) === kind);
  if (matching.length > 0) {
    // Highest matching attachment (smallest heightFromTop).
    const best = matching.reduce((m, a) => a.heightFromTop < m.heightFromTop ? a : m);
    return Math.max(0, aboveGroundHeight(p) - best.heightFromTop);
  }
  return Math.max(0, aboveGroundHeight(p) * DEFAULT_ATTACH_FRACTION[kind]);
}

// Kept for backwards compat (PDF exporter default).
export function pickAttachHeight(p: PoleState): number {
  return resolveAttachHeight(p, "primary");
}
