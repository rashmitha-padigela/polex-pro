// Plan & Profile engineering sheet — SVG drafting driven by live project data.
// DrawingConfig changes presentation only; poles, spans and elevations stay in the caller.

import { forwardRef, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState } from "react";
import {
  computeExtents, conductorSeries, elevationAt, groundSeries, groundSegments, latLngToWorld, measurementGeometry, planNorm,
  type ClearancePick, type LayerId, type Measurement, type SheetData, type Structure,
} from "@/lib/plan-profile/model";
import { detectSheetPreset, formatStation, SHEET_PRESETS, type DrawingConfig, type LegendItem, type TextStyle } from "@/lib/plan-profile/config";
import { formatLength, type UnitFormat } from "@/lib/units";
import type { StaticMapBBox } from "@/lib/staticmap.functions";
import { governingGroundClearances, layoutProfileClearanceBadges, type AutoClearance } from "@/lib/plan-profile/clearances";
import type { CrossingClearance } from "@/lib/plan-profile/crossings";
import { CrossingLayer, CrossingProfileFallback, CrossingSchedule } from "@/components/plan-profile/CrossingLayer";
import { TerrainPlanLayer } from "@/components/pole-designer/TerrainPlanLayer";

const STATUS_COLOR = { pass: "#15803d", warn: "#d97706", fail: "#dc2626", needs_review: "#6b7280" } as const;
const STATUS_TEXT = { pass: "PASS", warn: "WARN", fail: "FAIL", needs_review: "REVIEW" } as const;

export const SHEET_W = 1700;
export const SHEET_H = 1150;
const B = 12;
const TITLE_H = 112;
const INK = "#111111";
const GRID_MINOR = "#d0d0d0";
const GRID_MAJOR = "#a8a8a8";
const F = "'Helvetica Neue', Helvetica, Arial, sans-serif";

export interface SheetHandle {
  zoomIn(): void; zoomOut(): void; fit(): void; reset(): void;
  svg(): SVGSVGElement | null;
}

/** Kinds of editable text on the sheet. */
export type AnnoKind = "note" | "label" | "free" | "legend";

interface Props {
  data: SheetData;
  config: DrawingConfig;
  layers: Record<LayerId, boolean>;
  selectedId: string | null;
  onSelect(id: string | null): void;
  /** Move a draggable annotation: profile callout, plan label, free text or the legend block. */
  onMoveAnnotation?(kind: AnnoKind, key: string, dx: number, dy: number): void;
  /** Commit edited annotation text (newline separated for multi-line callouts). */
  onEditAnnotation?(kind: AnnoKind, key: string, text: string): void;
  /** Text element selected for font/colour editing, keyed `note:id` / `label:key` / `free:id`. */
  selectedTextKey?: string | null;
  onSelectText?(key: string | null): void;
  background?: { dataUrl: string; covered: StaticMapBBox } | null;
  clearanceMode?: boolean;
  measurements?: Measurement[];
  pending?: ClearancePick | null;
  onPick?(pick: ClearancePick): void;
  selectedMeasurementId?: string | null;
  onSelectMeasurement?(id: string | null): void;
  onMoveMeasurementLabel?(id: string, dx: number, dy: number): void;
  unitFormat?: UnitFormat;
  autoClearances?: AutoClearance[];
  highlightClearanceId?: string | null;
  onSelectClearance?(id: string | null): void;
  crossings?: CrossingClearance[];
  highlightCrossingId?: string | null;
  onSelectCrossing?(id: string): void;
}

function boxSize(lines: string[], size: number, pad: number) {
  return {
    w: Math.max(1, ...lines.map((line) => line.length)) * size * 0.56 + pad * 2,
    h: lines.length * (size + 2) + pad * 2 - 2,
  };
}

/** Legend symbol renderer — shared by the sheet legend and the editor swatches. */
export function LegendGlyph({ item, x, y }: { item: LegendItem; x: number; y: number }) {
  const s = Math.max(4, item.size);
  const w = Math.max(1, item.thickness);
  const dash = item.dashed ? `${Math.max(3, w * 3)} ${Math.max(2, w * 2)}` : undefined;
  const common = { stroke: item.color, strokeWidth: w, strokeDasharray: dash };
  switch (item.symbol) {
    case "line":
    case "dashed-line":
      return <line x1={x} y1={y} x2={x + s} y2={y} {...common} strokeDasharray={item.symbol === "dashed-line" ? `${Math.max(3, w * 3)} ${Math.max(2, w * 2)}` : dash} />;
    case "circle":
      return <circle cx={x + s / 2} cy={y} r={s / 2} fill="none" {...common} />;
    case "solid-circle":
      return <circle cx={x + s / 2} cy={y} r={s / 2} fill={item.color} stroke="none" />;
    case "square":
      return <rect x={x} y={y - s / 2} width={s} height={s} fill="none" {...common} />;
    case "solid-square":
      return <rect x={x} y={y - s / 2} width={s} height={s} fill={item.color} stroke="none" />;
    case "triangle":
      return <polygon points={`${x + s / 2},${y - s / 2} ${x + s},${y + s / 2} ${x},${y + s / 2}`} fill="none" {...common} />;
    case "marker":
      return <g><circle cx={x + s / 2} cy={y} r={Math.max(2, s / 4)} fill={item.color} stroke="none" /><circle cx={x + s / 2} cy={y} r={s / 2} fill="none" {...common} /></g>;
    case "cross":
      return <g {...common}><line x1={x} y1={y - s / 2} x2={x + s} y2={y + s / 2} /><line x1={x} y1={y + s / 2} x2={x + s} y2={y - s / 2} /></g>;
    default:
      return null;
  }
}

function TextBox({ x, y, lines, size = 11, pad = 4, align = "left", fill = "#f2f2f2", stroke = "#7a7a7a", bold = false, style, selected = false, onPointerDown, onDoubleClick, cursor }: {
  x: number; y: number; lines: string[]; size?: number; pad?: number;
  align?: "left" | "center"; fill?: string; stroke?: string; bold?: boolean;
  style?: TextStyle; selected?: boolean;
  onPointerDown?: (e: React.PointerEvent) => void;
  onDoubleClick?: (e: React.MouseEvent) => void;
  cursor?: string;
}) {
  const fs = style?.size ?? size;
  const family = style?.family ?? F;
  const weight = style?.weight ?? (bold ? 700 : 400);
  const color = style?.color ?? INK;
  const anchor = style?.align ?? "left";
  const { w, h } = boxSize(lines, fs, pad);
  const bx = align === "center" ? x - w / 2 : x;
  const tx = anchor === "center" ? bx + w / 2 : anchor === "right" ? bx + w - pad : bx + pad;
  const textAnchor = anchor === "center" ? "middle" : anchor === "right" ? "end" : "start";
  return <g onPointerDown={onPointerDown} onDoubleClick={onDoubleClick} style={cursor ? { cursor } : undefined}>
    <rect x={bx} y={y} width={w} height={h} fill={fill} stroke={selected ? "#059669" : stroke} strokeWidth={selected ? 1.4 : 0.6} />
    {lines.map((line, i) => <text key={`${line}-${i}`} x={tx} y={y + pad + fs - 1 + i * (fs + 2)} textAnchor={textAnchor} fontSize={fs} fontFamily={family} fill={color} fontWeight={weight}>{line}</text>)}
  </g>;
}


function offsetPolygon(pts: Array<[number, number]>, w: number): string {
  const left: string[] = [], right: string[] = [];
  for (let i = 0; i < pts.length; i += 1) {
    const a = pts[Math.max(0, i - 1)], b = pts[Math.min(pts.length - 1, i + 1)];
    const dx = b[0] - a[0], dy = b[1] - a[1], len = Math.hypot(dx, dy) || 1;
    const nx = (-dy / len) * w, ny = (dx / len) * w;
    left.push(`${pts[i][0] + nx},${pts[i][1] + ny}`); right.unshift(`${pts[i][0] - nx},${pts[i][1] - ny}`);
  }
  return [...left, ...right].join(" ");
}

function Dimension({ x, y1, y2, label }: { x: number; y1: number; y2: number; label: string }) {
  const top = Math.min(y1, y2), bottom = Math.max(y1, y2);
  return <g stroke={INK} fill={INK} strokeWidth={0.8} fontFamily={F} fontSize={11}>
    <line x1={x} y1={top} x2={x} y2={bottom} />
    <path d={`M${x - 4},${top + 7} L${x},${top} L${x + 4},${top + 7}`} fill="none" />
    <path d={`M${x - 4},${bottom - 7} L${x},${bottom} L${x + 4},${bottom - 7}`} fill="none" />
    <rect x={x - 3} y={(top + bottom) / 2 - 10} width={38} height={16} fill="#ffffff" stroke="none" />
    <text x={x + 3} y={(top + bottom) / 2 + 2} stroke="none">{label}</text>
  </g>;
}

export const Sheet = forwardRef<SheetHandle, Props>(function Sheet({
  data, config, layers, selectedId, onSelect, onMoveAnnotation, onEditAnnotation, background,
  clearanceMode = false, measurements = [], pending = null, onPick, selectedMeasurementId = null,
  onSelectMeasurement, onMoveMeasurementLabel, unitFormat, selectedTextKey = null, onSelectText,
  autoClearances = [], highlightClearanceId = null, onSelectClearance,
  crossings = [], highlightCrossingId = null, onSelectCrossing,
}, ref) {
  const width = Math.max(900, config.page.w);
  const height = Math.max(650, config.page.h);
  const plan = useMemo(() => {
    const x = 72, y = config.page.margin + 4, w = Math.max(420, width - 194);
    return { x, y, w, h: Math.max(180, Math.min(config.plan.h, height - 300)) };
  }, [config.page.margin, config.plan.h, height, width]);
  const prof = useMemo(() => {
    const x = plan.x, y = plan.y + plan.h + config.plan.gap, w = plan.w;
    const available = height - y - TITLE_H - config.page.margin - 8;
    return { x, y, w, h: Math.max(180, config.profile.h || available) };
  }, [config.page.margin, config.plan.gap, height, plan]);
  const plot = useMemo(() => ({ x: prof.x, y: prof.y, w: prof.w, h: Math.max(120, prof.h - 48) }), [prof]);
  const footerY = height - TITLE_H - config.page.margin;

  const svgRef = useRef<SVGSVGElement | null>(null);
  const worldRef = useRef<SVGGElement | null>(null);
  const [view, setView] = useState({ k: 1, x: 0, y: 0 });
  const viewRef = useRef(view); viewRef.current = view;
  const drag = useRef<{ mode: "pan" | "dim" | AnnoKind; id?: string; sx: number; sy: number; ox: number; oy: number } | null>(null);
  const [editing, setEditing] = useState<{ kind: AnnoKind; key: string; x: number; y: number; w: number; h: number; value: string } | null>(null);


  useImperativeHandle(ref, () => ({
    zoomIn: () => setView((v) => ({ ...v, k: Math.min(8, v.k * 1.25) })),
    zoomOut: () => setView((v) => ({ ...v, k: Math.max(0.2, v.k / 1.25) })),
    fit: () => setView({ k: 1, x: 0, y: 0 }),
    reset: () => setView({ k: 1, x: 0, y: 0 }),
    svg: () => svgRef.current,
  }), []);

  useEffect(() => {
    const el = svgRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const dy = e.deltaY * (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 100 : 1);
      const current = viewRef.current, next = Math.min(8, Math.max(0.2, current.k * Math.exp(-dy * 0.0015)));
      const rect = el.getBoundingClientRect(), scale = width / rect.width;
      const px = (e.clientX - rect.left) * scale, py = (e.clientY - rect.top) * scale, factor = next / current.k;
      setView({ k: next, x: px - (px - current.x) * factor, y: py - (py - current.y) * factor });
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [width]);

  const toWorld = useCallback((e: React.PointerEvent) => {
    const g = worldRef.current, ctm = g?.getScreenCTM();
    if (!ctm) return { x: 0, y: 0 };
    const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(ctm.inverse());
    return { x: p.x, y: p.y };
  }, []);
  const extBase = useMemo(() => computeExtents(data, plot.h / plot.w), [data, plot.h, plot.w]);
  const ext = useMemo(() => {
    if (!config.profile.autoRange) {
      const stMin = Math.min(config.profile.stStart, config.profile.stEnd), stMax = Math.max(config.profile.stStart, config.profile.stEnd);
      const elMin = Math.min(config.profile.elMin, config.profile.elMax), elMax = Math.max(config.profile.elMin, config.profile.elMax);
      return { ...extBase, stMin, stMax: Math.max(stMin + 1, stMax), elMin, elMax: Math.max(elMin + 1, elMax), stStep: Math.max(0.01, config.profile.stStep), elStep: Math.max(0.01, config.profile.elStep) };
    }
    const stMin = extBase.stMin, stMax = extBase.stMax;
    return { ...extBase, stStep: config.profile.stStep > 0 ? config.profile.stStep : extBase.stStep, elStep: config.profile.elStep > 0 ? config.profile.elStep : extBase.elStep, stMin, stMax };
  }, [config.profile, extBase]);
  // Explicit scales alter the engineering window (not merely the CSS zoom):
  // a larger 1:N denominator shows more real-world feet in the same viewport.
  const scaledExt = useMemo(() => {
    const stMid = (ext.stMin + ext.stMax) / 2, elMid = (ext.elMin + ext.elMax) / 2;
    const stationSpan = config.profile.hScale > 0 ? Math.max(1, plot.w / 72 * config.profile.hScale * 12) : ext.stMax - ext.stMin;
    const elevationSpan = config.profile.vScale > 0 ? Math.max(1, plot.h / 72 * config.profile.vScale * 12) : ext.elMax - ext.elMin;
    return { ...ext, stMin: stMid - stationSpan / 2, stMax: stMid + stationSpan / 2, elMin: elMid - elevationSpan / 2, elMax: elMid + elevationSpan / 2 };
  }, [config.profile.hScale, config.profile.vScale, ext, plot.h, plot.w]);
  const xOfSt = (st: number) => plot.x + ((st - scaledExt.stMin) / Math.max(1, scaledExt.stMax - scaledExt.stMin)) * plot.w;
  const yOfEl = (el: number) => plot.y + plot.h - ((el - scaledExt.elMin) / Math.max(1, scaledExt.elMax - scaledExt.elMin)) * plot.h;
  const elOfY = (y: number) => scaledExt.elMin + ((plot.y + plot.h - y) / plot.h) * (scaledExt.elMax - scaledExt.elMin);
  const planX = (p: number) => plan.x + p * plan.w, planY = (p: number) => plan.y + p * plan.h;
  const geo = data.geo;
  const bgRect = useMemo(() => {
    if (!geo || !background?.covered) return null;
    const nw = latLngToWorld(geo, background.covered.north, background.covered.west);
    const se = latLngToWorld(geo, background.covered.south, background.covered.east);
    const x1 = plan.x + planNorm(nw.x, geo.minX, geo.width, geo.pad) * plan.w;
    const x2 = plan.x + planNorm(se.x, geo.minX, geo.width, geo.pad) * plan.w;
    const y1 = plan.y + planNorm(nw.z, geo.minZ, geo.height, geo.pad) * plan.h;
    const y2 = plan.y + planNorm(se.z, geo.minZ, geo.height, geo.pad) * plan.h;
    const w = Math.abs(x2 - x1), h = Math.abs(y2 - y1);
    if (!Number.isFinite(w) || !Number.isFinite(h) || w < 1 || h < 1) return null;
    return { x: Math.min(x1, x2), y: Math.min(y1, y2), w, h };
  }, [background, geo, plan]);

  // Real conductor + ground longitudinal geometry (never synthesised).
  const conductors = useMemo(() => conductorSeries(data), [data]);
  const ground = useMemo(() => groundSeries(data), [data]);
  const fmt = unitFormat;
  const dimText = (ft: number) => fmt ? formatLength(ft, fmt) : `${ft.toFixed(2)}\u2032`;

  const stOfX = (x: number) => scaledExt.stMin + ((x - plot.x) / Math.max(1, plot.w)) * (scaledExt.stMax - scaledExt.stMin);
  const pickAt = (x: number, y: number): ClearancePick | null => {
    const st = stOfX(x);
    const candidates: Array<{ pick: ClearancePick; dy: number }> = [];
    for (const c of conductors) {
      const el = elevationAt(c.points, st);
      if (el == null) continue;
      candidates.push({ pick: { target: { kind: "conductor", seriesId: c.id }, st, el }, dy: Math.abs(yOfEl(el) - y) });
    }
    for (const segment of groundSegments(data)) {
      const gEl = elevationAt(segment, st);
      const routeId = segment[0]?.routeId;
      if (gEl != null) candidates.push({ pick: { target: { kind: "ground", ...(routeId ? { routeId } : {}) }, st, el: gEl }, dy: Math.abs(yOfEl(gEl) - y) });
    }
    const best = candidates.sort((a, b) => a.dy - b.dy)[0];
    return best && best.dy <= 26 ? best.pick : null;
  };
  const onPointerDown = (e: React.PointerEvent) => {
    if (drag.current) return;
    const v = viewRef.current;
    drag.current = { mode: "pan", sx: e.clientX, sy: e.clientY, ox: v.x, oy: v.y };
    (e.target as Element).setPointerCapture?.(e.pointerId);
  };
  // Structures are locked in Plan and Profile: they can be selected, never dragged.
  const selectStructure = (e: React.PointerEvent, id: string) => {
    e.stopPropagation(); onSelect(id);
  };
  const startAnnotationDrag = (e: React.PointerEvent, kind: AnnoKind, key: string, dx: number, dy: number) => {
    e.stopPropagation();
    drag.current = { mode: kind, id: key, sx: e.clientX, sy: e.clientY, ox: dx, oy: dy };
    (e.target as Element).setPointerCapture?.(e.pointerId);
  };

  const localScale = () => {
    const rect = svgRef.current?.getBoundingClientRect();
    if (!rect) return null;
    return width / rect.width / Math.max(0.01, viewRef.current.k);
  };
  const onPointerMove = (e: React.PointerEvent) => {
    const d = drag.current; if (!d) return;
    if (d.mode === "pan") {
      const svg = svgRef.current, rect = svg?.getBoundingClientRect();
      if (!rect) return;
      const scale = width / rect.width;
      setView((v) => ({ ...v, x: d.ox + (e.clientX - d.sx) * scale, y: d.oy + (e.clientY - d.sy) * scale }));
    } else if (d.id) {
      const scale = localScale();
      if (scale == null) return;
      const nx = d.ox + (e.clientX - d.sx) * scale, ny = d.oy + (e.clientY - d.sy) * scale;
      if (d.mode === "dim") onMoveMeasurementLabel?.(d.id, nx, ny);
      else onMoveAnnotation?.(d.mode, d.id, nx, ny);
    }
  };
  const endDrag = () => { drag.current = null; };

  const majors = (start: number, end: number, step: number) => {
    const values: number[] = [], safe = Math.max(0.01, step), first = Math.ceil(start / safe) * safe;
    for (let v = first; v <= end + safe * 0.001 && values.length < 400; v += safe) values.push(+v.toFixed(6));
    return values;
  };
  const vMajors = majors(scaledExt.stMin, scaledExt.stMax, scaledExt.stStep), hMajors = majors(scaledExt.elMin, scaledExt.elMax, scaledExt.elStep);
  const minorDiv = (n: number) => Math.max(1, Math.min(12, Math.round(n)));
  const stationLabel = (value: number) => formatStation(value, config.profile.stDecimals, config.profile.stFormat);
  const textSize = config.draw.textSize, labelSize = config.plan.labelSize;
  const labelOffset = (key: string) => config.labelOffsets[key] ?? { dx: 0, dy: 0 };
  const labelTextOf = (key: string, fallback: string) => key.startsWith("pole:") ? (data.structures.find(s => s.id === key.slice(5))?.description || fallback) : config.labelText[key] ?? fallback;
  const beginEdit = (kind: AnnoKind, key: string, x: number, y: number, lines: string[], size: number) => {
    const { w, h } = boxSize(lines, size, 4);
    setEditing({ kind, key, x, y, w: Math.max(90, w), h: Math.max(20, h), value: lines.join("\n") });
  };
  const styleKey = (kind: AnnoKind, key: string) => `${kind}:${key}`;
  const styleOf = (kind: AnnoKind, key: string) => config.textStyles[styleKey(kind, key)];
  const annoProps = (kind: AnnoKind, key: string, x: number, y: number, lines: string[], size: number) => ({
    cursor: "move",
    style: styleOf(kind, key),
    selected: selectedTextKey === styleKey(kind, key),
    onPointerDown: (e: React.PointerEvent) => {
      onSelectText?.(styleKey(kind, key));
      const free = kind === "free" ? config.freeTexts.find((t) => t.id === key) : null;
      const o = free ? { dx: free.x, dy: free.y } : kind === "note" ? (config.noteOffsets[key] ?? { dx: 0, dy: 0 }) : labelOffset(key);
      startAnnotationDrag(e, kind, key, o.dx, o.dy);
    },
    onDoubleClick: (e: React.MouseEvent) => { e.stopPropagation(); beginEdit(kind, key, x, y, lines, styleOf(kind, key)?.size ?? size); },
  });

  const profileScaleLabel = `${config.profile.hScale ? `1:${config.profile.hScale}` : "AUTO"} H / ${config.profile.vScale ? `1:${config.profile.vScale}` : "AUTO"} V`;
  const activePreset = detectSheetPreset(config.page);
  const sheetSizeLabel = activePreset ? SHEET_PRESETS[activePreset].shortLabel : `${config.page.w}×${config.page.h}`;
  const footerLayout = useMemo(() => {
    const tbW = Math.min(390, Math.max(270, Math.round(plan.w * 0.27)));
    const remW = Math.max(240, plan.w - tbW);
    const discX = plan.x + 10;
    const discW = Math.max(90, Math.floor(remW * 0.30) - 14);
    const notesX = plan.x + Math.floor(remW * 0.31);
    const notesW = Math.max(90, Math.floor(remW * 0.31) - 12);
    const legendX = plan.x + Math.floor(remW * 0.63);
    const legendW = Math.max(90, remW - Math.floor(remW * 0.63) - 8);
    const tbX = plan.x + plan.w - tbW;
    const tbCol1 = Math.round(tbW * 0.39);
    const tbCol2 = Math.round(tbW * 0.69);
    return { tbW, tbX, tbCol1, tbCol2, discX, discW, notesX, notesW, legendX, legendW };
  }, [plan.w, plan.x]);
  const groundAutoClearances = useMemo(
    () => governingGroundClearances(autoClearances, data.alignments, highlightClearanceId),
    [autoClearances, data.alignments, highlightClearanceId],
  );
  const verticalAutoClearances = useMemo(
    () => autoClearances.filter((c) => c.view === "profile" && c.kind !== "ground" && c.elTop != null && c.elBottom != null),
    [autoClearances],
  );
  const verticalBadgeY = useMemo(
    () => layoutProfileClearanceBadges(
      verticalAutoClearances.map((c) => ({
        id: c.id,
        x: xOfSt(c.st),
        y: (yOfEl(c.elTop as number) + yOfEl(c.elBottom as number)) / 2 - 7,
        h: 13,
      })),
      { minY: plot.y + 4, maxY: plot.y + plot.h - 6 },
    ),
    [plot.h, plot.y, scaledExt, verticalAutoClearances],
  );
  const structureNotes = useMemo(() => {
    const placed: Array<{ x: number; y: number; w: number; h: number }> = [];
    return data.structures.filter(s => Number.isFinite(s.station)).map((s, i) => {
      const x = xOfSt(s.station);
      const offset = config.noteOffsets[s.id] ?? { dx: 0, dy: 0 };
      const defaults = [
        `STRUCTURE: ${s.description || s.id}`,
        `STATION=${formatStation(s.station, config.profile.stDecimals, config.profile.stFormat)}`,
        `HT=${s.ht.toFixed(2)}`,
        ...(Number.isFinite(s.totalLength) ? [`TOTAL LENGTH=${(s.totalLength as number).toFixed(2)}`, `EMBED=${(s.embed ?? 0).toFixed(2)}`] : []),
        `ELE=${s.elevation.toFixed(config.profile.elDecimals)}`,
      ];
      const lines = (config.noteText[s.id] ?? defaults.join("\n")).split("\n");
      const { w: bw, h: bh } = boxSize(lines, config.draw.annotationSize, 4);
      const baseBx = Math.max(plot.x + 8, Math.min(plot.x + plot.w - bw - 8, x - (i % 2 ? bw - 8 : 8)));
      let baseBy = Math.max(plot.y + 28, Math.min(plot.y + plot.h - bh - 12, yOfEl(s.elevation + s.ht) - bh - 26));
      for (let pass = 0; pass < 6; pass += 1) {
        const hit = placed.find(
          (p) => baseBx < p.x + p.w + 6 && baseBx + bw + 6 > p.x && baseBy < p.y + p.h + 6 && baseBy + bh + 6 > p.y,
        );
        if (!hit) break;
        const above = hit.y - bh - 8;
        const below = hit.y + hit.h + 8;
        if (above >= plot.y + 24) baseBy = above;
        else if (below + bh <= plot.y + plot.h - 12) baseBy = below;
        else break;
      }
      placed.push({ x: baseBx, y: baseBy, w: bw, h: bh });
      return { s, lines, bx: baseBx + offset.dx, by: baseBy + offset.dy };
    });
  }, [config.draw.annotationSize, config.noteOffsets, config.noteText, config.profile.elDecimals, config.profile.stDecimals, config.profile.stFormat, data.structures, plot.h, plot.w, plot.x, plot.y, scaledExt]);

  // Editable title-block / footer fields. Stored as label annotations under `title:*`
  // so they persist per project alongside the other editable sheet text.
  const titleText = (key: string, fallback: string) => labelTextOf(`title:${key}`, fallback);
  const titleProps = (key: string, fallback: string, absX: number, absY: number, size: number) => {
    const k = `title:${key}`, sk = `label:${k}`, st = config.textStyles[sk];
    return {
      fontSize: st?.size ?? size,
      fontFamily: st?.family ?? F,
      fill: selectedTextKey === sk ? "#047857" : (st?.color ?? INK),
      fontWeight: st?.weight,
      style: { cursor: "text" as const },
      onPointerDown: (e: React.PointerEvent) => { e.stopPropagation(); onSelectText?.(sk); },
      onDoubleClick: (e: React.MouseEvent) => {
        e.stopPropagation();
        beginEdit("label", k, absX, absY, titleText(key, fallback).split("\n"), st?.size ?? size);
      },
    };
  };
  const TitleLines = ({ tkey, fallback, x, y, absX, absY, size, lineH, bold }: { tkey: string; fallback: string; x: number; y: number; absX: number; absY: number; size: number; lineH: number; bold?: boolean }) => {
    const lines = titleText(tkey, fallback).split("\n");
    return <text x={x} y={y} {...titleProps(tkey, fallback, absX, absY, size)} fontWeight={config.textStyles[`label:title:${tkey}`]?.weight ?? (bold ? 700 : undefined)}>
      {lines.map((ln, i) => <tspan key={`${tkey}-${i}`} x={x} dy={i === 0 ? 0 : lineH}>{ln}</tspan>)}
    </text>;
  };

  return <svg ref={svgRef} viewBox={`0 0 ${width} ${height}`} width="100%" style={{ display: "block", background: "#ffffff", touchAction: "none", cursor: drag.current?.mode === "pan" ? "grabbing" : "default" }} onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={endDrag} onPointerLeave={endDrag} shapeRendering="geometricPrecision">
    <rect x={0} y={0} width={width} height={height} fill="#ffffff" />
    <g ref={worldRef} transform={`translate(${view.x} ${view.y}) scale(${view.k})`}>
      <rect x={B} y={B} width={width - 2 * B} height={height - 2 * B} fill="none" stroke={INK} strokeWidth={1.6} />
      <clipPath id="planClip"><rect x={plan.x} y={plan.y} width={plan.w} height={plan.h} /></clipPath>
      <g clipPath="url(#planClip)">
        {layers.planBackground && data.geo && <rect x={plan.x} y={plan.y} width={plan.w} height={plan.h} fill="#f7f7f4" />}
        {layers.planBackground && background && bgRect && <image href={background.dataUrl} x={bgRect.x} y={bgRect.y} width={bgRect.w} height={bgRect.h} opacity={config.plan.mapOpacity} preserveAspectRatio="none" />}
        {data.planFrame && <TerrainPlanLayer project={(x, z) => { const f = data.planFrame; return f ? [planX(f.pad + (x - f.minX) / f.width * (1 - 2 * f.pad)), planY(f.pad + (z - f.minZ) / f.height * (1 - 2 * f.pad))] : [0, 0]; }} />}
        {layers.planFeatures && data.buildings?.map((building) => {
          const pts = building.pts.map(([a, b]) => [planX(a), planY(b)] as [number, number]);
          return <g key={building.id}><polygon points={pts.map((p) => p.join(",")).join(" ")} fill="#e5e7eb" stroke="#6b7280" strokeWidth={config.draw.lineWidth} />{layers.labels && (() => { const key = `building:${building.id}`, off = labelOffset(key), lines = labelTextOf(key, building.name).split("\n"), bx = (pts[0]?.[0] ?? plan.x) + 5 + off.dx, by = (pts[0]?.[1] ?? plan.y) + 5 + off.dy; return <TextBox x={bx} y={by} lines={lines} size={labelSize} fill="#ffffff" stroke="#9ca3af" {...annoProps("label", key, bx, by, lines, labelSize)} />; })()}</g>;
        })}
        {layers.roads && data.roads.map((r) => { const pts = r.pts.map(([a, b]) => [planX(a), planY(b)] as [number, number]); const half = r.width * plan.h; return <g key={r.id}><polygon points={offsetPolygon(pts, half + 3)} fill="#cfcfc8" /><polygon points={offsetPolygon(pts, half)} fill="#b9b9b3" stroke="#8f8f89" strokeWidth={config.draw.lineWidth} /><polyline points={pts.map((p) => p.join(",")).join(" ")} fill="none" stroke="#f5f3e7" strokeWidth={config.draw.lineWidth} strokeDasharray="14 12" /></g>; })}
        {layers.roads && layers.labels && data.roads.map((r) => { const pts = r.pts.map(([a, b]) => [planX(a), planY(b)] as [number, number]); const i = Math.max(1, Math.floor(pts.length / 2)), a = pts[i - 1], b = pts[i]; if (!a || !b) return null; let angle = Math.atan2(b[1] - a[1], b[0] - a[0]) * 180 / Math.PI; if (angle > 90) angle -= 180; if (angle < -90) angle += 180; const key = `road:${r.id}`, off = labelOffset(key), lines = labelTextOf(key, r.name).split("\n"); const mx = (a[0] + b[0]) / 2 + off.dx, my = (a[1] + b[1]) / 2 + off.dy; return <g key={`road-label-${r.id}`} transform={`translate(${mx} ${my}) rotate(${angle})`}><TextBox x={0} y={-9} lines={lines} size={labelSize} align="center" fill="#ffffff" stroke="#9a9a9a" {...annoProps("label", key, mx, my - 9, lines, labelSize)} /></g>; })}
        {layers.alignment && data.alignments.map((a) => { const f = data.structures.find((s) => s.id === a.fromId), t = data.structures.find((s) => s.id === a.toId); if (!f || !t) return null; return <line key={a.id} x1={planX(f.px)} y1={planY(f.py)} x2={planX(t.px)} y2={planY(t.py)} stroke={a.color} strokeWidth={1.4 * config.draw.lineWidth} />; })}
        {layers.dimensions && autoClearances.filter((c) => c.view === "plan" && c.planA && c.planB).map((c) => { const color = STATUS_COLOR[c.status], x1 = planX(c.planA![0]), y1 = planY(c.planA![1]), x2 = planX(c.planB![0]), y2 = planY(c.planB![1]), t = `${dimText(c.measured_ft)} ${STATUS_TEXT[c.status]}`; return <g key={c.id} stroke={color} fill={color} style={{ cursor: "pointer" }} strokeWidth={highlightClearanceId === c.id ? 2 : 1} onPointerDown={(e) => { e.stopPropagation(); onSelectClearance?.(c.id); }}><title>{`${c.label} — ${c.rule}${c.reason ? ` — ${c.reason}` : ""}`}</title><line x1={x1} y1={y1} x2={x2} y2={y2} strokeDasharray="4 2" /><circle cx={x1} cy={y1} r={2} /><text x={(x1 + x2) / 2 + 4} y={(y1 + y2) / 2 - 3} stroke="#ffffff" strokeWidth={2.5} paintOrder="stroke" fontFamily={F} fontSize={9} fontWeight={700}>{t}</text></g>; })}
        {layers.dimensions && autoClearances.filter((c) => c.view === "profile" && c.status === "fail").map((c) => { const a = data.alignments.find((al) => al.id === c.spanIds[0]); const f = a && data.structures.find((s) => s.id === a.fromId), to = a && data.structures.find((s) => s.id === a.toId); if (!f || !to || to.station === f.station) return null; const t = Math.max(0, Math.min(1, (c.st - f.station) / (to.station - f.station))); const cx = planX(f.px + (to.px - f.px) * t), cy = planY(f.py + (to.py - f.py) * t); return <g key={`pv-${c.id}`} style={{ cursor: "pointer" }} onPointerDown={(e) => { e.stopPropagation(); onSelectClearance?.(c.id); }}><title>{`${c.label}: ${dimText(c.measured_ft)} < ${c.required_ft != null ? dimText(c.required_ft) : "?"}`}</title><path d={`M${cx},${cy - 9} L${cx + 8},${cy + 6} L${cx - 8},${cy + 6} Z`} fill="#dc2626" stroke="#ffffff" strokeWidth={1} /><text x={cx} y={cy + 4} textAnchor="middle" fontSize={9} fontWeight={800} fill="#ffffff" fontFamily={F}>!</text></g>; })}
        {layers.structures && data.structures.map((s) => { const cx = planX(s.px), cy = planY(s.py), selected = selectedId === s.id, key = `pole:${s.id}`, off = labelOffset(key), lines = labelTextOf(key, s.description || s.id).split("\n"), lx = cx + 10 + off.dx, ly = cy - 26 + off.dy; return <g key={s.id}><g style={{ cursor: "pointer" }} onPointerDown={(e) => selectStructure(e, s.id)}><circle cx={cx} cy={cy} r={12} fill="none" stroke={selected ? "#059669" : "none"} strokeWidth={1.2} strokeDasharray="3 2" /><circle cx={cx} cy={cy} r={6.5} fill="#e11d48" stroke="#7f1020" strokeWidth={1.2} /><circle cx={cx} cy={cy} r={2} fill="#ffffff" /></g>{layers.labels && <TextBox x={lx} y={ly} lines={lines} size={labelSize} fill="#ffffff" stroke="#6b6b6b" bold {...annoProps("label", key, lx, ly, lines, labelSize)} />}</g>; })}
        {crossings.length > 0 && <CrossingLayer view="plan" crossings={crossings} highlightId={highlightCrossingId} onSelect={onSelectCrossing} dimText={dimText} stationText={stationLabel} planX={planX} planY={planY} planBounds={plan} />}
      </g>
      <rect x={plan.x} y={plan.y} width={plan.w} height={plan.h} fill="none" stroke={INK} strokeWidth={config.draw.lineWidth} />
      <TextBox x={plan.x + 14} y={plan.y + 12} lines={["PLAN VIEW"]} size={labelSize} fill="#ffffff" stroke="#8a8a8a" />
      <g transform={`translate(${plan.x + plan.w + 28} ${plan.y + 28}) rotate(${config.plan.northDeg} 28 28)`} stroke={INK} fill="none" fontFamily={F}><circle cx={28} cy={28} r={19} strokeWidth={0.8} /><line x1={28} y1={55} x2={28} y2={0} strokeWidth={1.1} /><path d="M28 0 L22 14 L28 10 L34 14 Z" fill={INK} /><text x={28} y={73} fill={INK} stroke="none" textAnchor="middle" fontSize={labelSize} fontWeight={700}>N</text></g>

      {data.profileIssue ? (
        crossings.length > 0 ? (
          <CrossingProfileFallback
            crossings={crossings}
            profileIssue={data.profileIssue}
            bounds={prof}
            highlightId={highlightCrossingId}
            onSelect={onSelectCrossing}
            dimText={dimText}
            stationText={stationLabel}
          />
        ) : <foreignObject x={prof.x} y={prof.y} width={prof.w} height={prof.h}>
        <div className="flex h-full flex-col justify-center gap-2 border border-border bg-background px-8 text-sm text-muted-foreground">
          <strong className="text-foreground">Profile unavailable</strong>
          <p>{data.profileIssue}</p>
        </div>
      </foreignObject>
      ) : <g>
      {layers.profileGrid && config.draw.grid && <g><g stroke={GRID_MINOR} strokeWidth={0.45}>{vMajors.slice(0, -1).flatMap((v, i) => Array.from({ length: minorDiv(config.profile.stMinor) - 1 }, (_, k) => <line key={`vm-${i}-${k}`} x1={xOfSt(v + ((vMajors[i + 1] - v) * (k + 1)) / minorDiv(config.profile.stMinor))} y1={plot.y} x2={xOfSt(v + ((vMajors[i + 1] - v) * (k + 1)) / minorDiv(config.profile.stMinor))} y2={plot.y + plot.h} />))}{hMajors.slice(0, -1).flatMap((h, i) => Array.from({ length: minorDiv(config.profile.elMinor) - 1 }, (_, k) => <line key={`hm-${i}-${k}`} x1={plot.x} y1={yOfEl(h + ((hMajors[i + 1] - h) * (k + 1)) / minorDiv(config.profile.elMinor))} x2={plot.x + plot.w} y2={yOfEl(h + ((hMajors[i + 1] - h) * (k + 1)) / minorDiv(config.profile.elMinor))} />))}</g><g stroke={GRID_MAJOR} strokeWidth={0.8}>{vMajors.map((v) => <line key={`vM-${v}`} x1={xOfSt(v)} y1={plot.y} x2={xOfSt(v)} y2={plot.y + plot.h} />)}{hMajors.map((h) => <line key={`hM-${h}`} x1={plot.x} y1={yOfEl(h)} x2={plot.x + plot.w} y2={yOfEl(h)} />)}</g></g>}
      <rect x={plot.x} y={plot.y} width={plot.w} height={plot.h} fill="none" stroke={INK} strokeWidth={config.draw.lineWidth} />
      {layers.labels && config.profile.labelSide !== "right" && hMajors.map((h) => <text key={`left-el-${h}`} x={plot.x - 10} y={yOfEl(h) + 4} textAnchor="end" fontSize={textSize} fontFamily={F} fill={INK}>{h.toFixed(config.profile.elDecimals)}</text>)}
      {layers.labels && config.profile.labelSide !== "left" && hMajors.map((h) => <text key={`right-el-${h}`} x={plot.x + plot.w + 10} y={yOfEl(h) + 4} fontSize={textSize} fontFamily={F} fill={INK}>{h.toFixed(config.profile.elDecimals)}</text>)}
      {layers.stationing && vMajors.map((v) => <text key={`st-${v}`} x={xOfSt(v) + 4} y={plot.y + plot.h + 6} fontSize={textSize} fontFamily={F} fill="#8a4b00" textAnchor="end" transform={`rotate(-90 ${xOfSt(v) + 4} ${plot.y + plot.h + 6})`}>{stationLabel(v)}</text>)}
      <TextBox x={plot.x + 28} y={plot.y + 10} lines={["PROFILE VIEW"]} size={textSize} fill="#ffffff" stroke="#8a8a8a" />
      {data.profileRoutes && <text x={plot.x + 180} y={plot.y + 23} fontSize={textSize} fontFamily={F} fill={INK}>{data.profileStationing === "recorded" ? "ALL ALIGNMENTS · RECORDED STATIONS" : "ALL ALIGNMENTS · INDEPENDENT STATIONS — NOT A SHARED CORRIDOR AXIS"}</text>}
      {layers.existingGround && groundSegments(data).map((segment, i) => segment.length > 1 && <polyline key={i} points={segment.map((g) => `${xOfSt(g.st)},${yOfEl(g.el)}`).join(" ")} fill="none" stroke="#6b4a1f" strokeWidth={1.6 * config.draw.lineWidth} />)}
      {layers.proposedProfile && conductors.map((c) => <g key={`cond-${c.id}`}>
        <polyline points={c.points.map((pt) => `${xOfSt(pt.st)},${yOfEl(pt.el)}`).join(" ")} fill="none" stroke={c.color} strokeWidth={1.6 * config.draw.lineWidth} strokeLinejoin="round" />
        {layers.labels && (() => { const mid = c.points[Math.floor(c.points.length / 2)]; if (!mid) return null; const alignment = data.alignments.find(a => a.id === c.id); const routeId = data.structures.find(s => s.id === alignment?.fromId)?.profileRouteId; const routeLabel = data.profileStationing === "independent" ? data.profileRoutes?.find(r => r.id === routeId)?.label : undefined; return <text x={xOfSt(mid.st)} y={yOfEl(mid.el) - 5} fontSize={textSize} fontFamily={F} fill={c.color} textAnchor="middle">{routeLabel ? `${routeLabel} · ` : ""}{c.label}{c.hasSag ? "" : " (NO SAG DATA)"}</text>; })()}
      </g>)}
      {layers.proposedProfile && conductors.length === 0 && <text x={plot.x + plot.w / 2} y={plot.y + 22} textAnchor="middle" fontSize={textSize + 1} fontFamily={F} fill="#b91c1c">No conductor data available for this project.</text>}
      {clearanceMode && <rect x={plot.x} y={plot.y} width={plot.w} height={plot.h} fill="transparent" style={{ cursor: "crosshair" }} onPointerDown={(e) => { e.stopPropagation(); const point = toWorld(e); const pick = pickAt(point.x, point.y); if (pick) onPick?.(pick); }} />}
      {pending && <g><circle cx={xOfSt(pending.st)} cy={yOfEl(pending.el)} r={5} fill="none" stroke="#059669" strokeWidth={1.6} /><circle cx={xOfSt(pending.st)} cy={yOfEl(pending.el)} r={2} fill="#059669" /></g>}
      {layers.dimensions && groundAutoClearances.map((c) => {
        const color = c.status === "fail" ? STATUS_COLOR.fail : c.status === "warn" ? STATUS_COLOR.warn : "#0f766e";
        const hl = highlightClearanceId === c.id;
        const x = xOfSt(c.st), yT = yOfEl(c.elTop as number), yB = yOfEl(c.elBottom as number);
        const top = Math.min(yT, yB), bottom = Math.max(yT, yB), a = 3.8;
        const mainText = `${dimText(c.measured_ft)}${c.status === "fail" || c.status === "warn" ? ` ${STATUS_TEXT[c.status]}` : ""}`;
        const staText = `@ STA ${stationLabel(c.st)}`;
        const labelW = Math.max(mainText.length * 6.4, staText.length * 5.4) + 10;
        const lx = x + 8 + labelW > plot.x + plot.w - 4 ? x - labelW - 8 : x + 8;
        const ly = (top + bottom) / 2;
        return <g key={c.id} data-clearance-kind="ground" stroke={color} fill={color} strokeWidth={hl ? 1.8 : 1.1} opacity={highlightClearanceId && !hl ? 0.45 : 1} style={{ cursor: "pointer" }} onPointerDown={(e) => { e.stopPropagation(); onSelectClearance?.(c.id); }}>
          <title>{`${c.label} — ${c.rule}${c.required_ft != null ? ` (REQ ${dimText(c.required_ft)})` : ""}${c.reason ? ` — ${c.reason}` : ""}`}</title>
          <line x1={x - 10} y1={top} x2={x + 10} y2={top} strokeDasharray="3 2" />
          <line x1={x - 10} y1={bottom} x2={x + 10} y2={bottom} strokeDasharray="3 2" />
          <line x1={x} y1={top} x2={x} y2={bottom} />
          {bottom - top > 16 && <>
            <path d={`M${x - a},${top + a * 1.8} L${x},${top} L${x + a},${top + a * 1.8} Z`} />
            <path d={`M${x - a},${bottom - a * 1.8} L${x},${bottom} L${x + a},${bottom - a * 1.8} Z`} />
          </>}
          <circle cx={x} cy={top} r={2.2} /><circle cx={x} cy={bottom} r={2.2} />
          <rect x={lx - 2} y={ly - 10} width={labelW} height={22} fill="#ffffff" fillOpacity={0.92} stroke={hl ? color : "none"} strokeWidth={0.7} />
          <text x={lx + 2} y={ly} stroke="none" fontFamily={F} fontSize={10.5} fontWeight={700}>{mainText}</text>
          <text x={lx + 2} y={ly + 10} stroke="none" fontFamily={F} fontSize={8.5} fontWeight={600}>{staText}</text>
        </g>;
      })}
      {layers.dimensions && verticalAutoClearances.map((c) => {
        const color = STATUS_COLOR[c.status], hl = highlightClearanceId === c.id;
        const x = xOfSt(c.st), yT = yOfEl(c.elTop as number), yB = yOfEl(c.elBottom as number);
        const text = `${dimText(c.measured_ft)}${c.required_ft != null ? ` (REQ ${dimText(c.required_ft)})` : ""} ${STATUS_TEXT[c.status]}`;
        const boxW = text.length * 5.6 + 8;
        const bx = x + 4 + boxW > plot.x + plot.w - 4 ? Math.max(plot.x + 4, x - boxW - 6) : x + 4;
        const by = verticalBadgeY[c.id] ?? ((yT + yB) / 2 - 7);
        return <g key={c.id} data-clearance-kind={c.kind} stroke={color} fill={color} strokeWidth={hl ? 2 : 1} opacity={highlightClearanceId && !hl ? 0.45 : 1} style={{ cursor: "pointer" }} onPointerDown={(e) => { e.stopPropagation(); onSelectClearance?.(c.id); }}>
          <title>{`${c.label} — ${c.rule}${c.reason ? ` — ${c.reason}` : ""}`}</title>
          <line x1={x} y1={yT} x2={x} y2={yB} strokeDasharray={c.kind === "structure_vertical" ? "2 2" : undefined} />
          <line x1={x - 5} y1={yT} x2={x + 5} y2={yT} /><line x1={x - 5} y1={yB} x2={x + 5} y2={yB} />
          <rect x={bx} y={by} width={boxW} height={13} fill="#ffffff" stroke={color} strokeWidth={0.7} />
          <text x={bx + 4} y={by + 9.5} stroke="none" fontFamily={F} fontSize={9} fontWeight={700}>{text}</text>
          {c.status === "fail" && <text x={x - 4} y={Math.max(yT, yB) + 14} stroke="none" fontFamily={F} fontSize={12} fontWeight={800}>⚠</text>}
        </g>;
      })}
      {layers.dimensions && measurements.map((m) => {
        const g = measurementGeometry(m, conductors, ground);
        if (!g) return null;
        const x = xOfSt(g.st), yTop = yOfEl(g.elTop), yBottom = yOfEl(g.elBottom), selected = selectedMeasurementId === m.id;
        const a = Math.max(3, m.arrowSize), label = `${m.label ? `${m.label} ` : ""}${dimText(g.value_ft)}`;
        const lx = x + 8 + m.dx, ly = (yTop + yBottom) / 2 + m.dy;
        return <g key={m.id} stroke={m.color} fill={m.color} strokeWidth={selected ? 1.6 : 1} onPointerDown={(e) => { e.stopPropagation(); onSelectMeasurement?.(m.id); }} style={{ cursor: "pointer" }}>
          <line x1={x - 14} y1={yTop} x2={x + 14} y2={yTop} strokeDasharray="4 3" />
          <line x1={x - 14} y1={yBottom} x2={x + 14} y2={yBottom} strokeDasharray="4 3" />
          <line x1={x} y1={yTop} x2={x} y2={yBottom} />
          <path d={`M${x - a},${yTop + a * 1.8} L${x},${yTop} L${x + a},${yTop + a * 1.8} Z`} />
          <path d={`M${x - a},${yBottom - a * 1.8} L${x},${yBottom} L${x + a},${yBottom - a * 1.8} Z`} />
          <circle cx={x} cy={yTop} r={2.2} /><circle cx={x} cy={yBottom} r={2.2} />
          <g onPointerDown={(e) => { e.stopPropagation(); onSelectMeasurement?.(m.id); drag.current = { mode: "dim", id: m.id, sx: e.clientX, sy: e.clientY, ox: m.dx, oy: m.dy }; (e.target as Element).setPointerCapture?.(e.pointerId); }} style={{ cursor: "move" }}>
            <rect x={lx - 2} y={ly - m.textSize} width={label.length * m.textSize * 0.6 + 8} height={m.textSize + 6} fill="#ffffff" stroke={selected ? m.color : "none"} strokeWidth={0.6} />
            <text x={lx + 2} y={ly} stroke="none" fontFamily={F} fontSize={m.textSize} fontWeight={700}>{label}</text>
            {g.projected && <text x={lx + 2} y={ly + m.textSize + 2} stroke="none" fontFamily={F} fontSize={m.textSize - 2}>@ STA {formatStation(g.st, config.profile.stDecimals, config.profile.stFormat)}</text>}
          </g>
        </g>;
      })}
      {layers.structures && data.structures.filter(s => Number.isFinite(s.station)).map((s: Structure) => { const x = xOfSt(s.station), yg = yOfEl(s.elevation), yt = yOfEl(s.elevation + s.ht), selected = selectedId === s.id; const label = s.description || s.id; return <g key={`profile-${s.id}`} style={{ cursor: "pointer" }} onPointerDown={(e) => selectStructure(e, s.id)}><line x1={x} y1={yg} x2={x} y2={yt} stroke={selected ? "#059669" : INK} strokeWidth={selected ? 1.8 : 1.2} /><line x1={x - 4} y1={yt + 5} x2={x + 4} y2={yt + 5} stroke={INK} strokeWidth={0.8} /><circle cx={x} cy={yt} r={2.2} fill={INK} /><polygon points={`${x - 5},${yg + 9} ${x + 5},${yg + 9} ${x},${yg}`} fill="none" stroke={INK} strokeWidth={0.9} />{layers.labels && <TextBox x={x + 5} y={yt - 24} lines={[label]} size={labelSize} fill="#ffffff" stroke="#6b6b6b" {...annoProps("label", `pole:${s.id}`, x + 5, yt - 24, [label], labelSize)} />}</g>; })}
      {layers.labels && structureNotes.map(({ s, lines, bx, by }) => <TextBox key={`ann-${s.id}`} x={bx} y={by} lines={lines} size={config.draw.annotationSize} fill="#eeeeee" stroke="#8a8a8a" {...annoProps("note", s.id, bx, by, lines, config.draw.annotationSize)} />)}

      {crossings.length > 0 && <CrossingLayer view="profile" crossings={crossings} highlightId={highlightCrossingId} onSelect={onSelectCrossing} dimText={dimText} stationText={stationLabel} xOfSt={xOfSt} yOfEl={yOfEl} plotBounds={plot} />}
      {crossings.length > 0 && <CrossingSchedule crossings={crossings} x={plot.x + plot.w - Math.min(plot.w - 20, 760) - 8} y={plot.y + 8} maxWidth={Math.min(plot.w - 20, 760)} maxRows={6} highlightId={highlightCrossingId} onSelect={onSelectCrossing} dimText={dimText} stationText={stationLabel} />}
      </g>}

      <g fontFamily={F} fill={INK}><rect x={plan.x} y={footerY} width={plan.w} height={TITLE_H} fill="#ffffff" stroke={INK} strokeWidth={1} />
        <clipPath id="footerDiscClip"><rect x={0} y={-10} width={footerLayout.discW} height={TITLE_H - 4} /></clipPath>
        <clipPath id="footerNotesClip"><rect x={0} y={-10} width={footerLayout.notesW} height={TITLE_H - 4} /></clipPath>
        <clipPath id="footerLegendClip"><rect x={-8} y={-12} width={footerLayout.legendW + 8} height={TITLE_H} /></clipPath>
        <g transform={`translate(${footerLayout.discX} ${footerY + 10})`} clipPath="url(#footerDiscClip)">
          <TitleLines bold tkey="disclaimerHeading" fallback="DISCLAIMER" x={0} y={0} absX={footerLayout.discX} absY={footerY + 2} size={8.5} lineH={10} />
          <TitleLines
            tkey="disclaimer"
            fallback={"FOR INFORMATIONAL AND COORDINATION PURPOSES. VERIFY FIELD CONDITIONS\nAND CLEARANCES BEFORE CONSTRUCTION. NOT A BOUNDARY SURVEY."}
            x={0} y={14} absX={footerLayout.discX} absY={footerY + 16} size={footerLayout.discW < 250 ? 5.5 : 6.8} lineH={footerLayout.discW < 250 ? 9 : 10}
          />
        </g>
        <g transform={`translate(${footerLayout.notesX} ${footerY + 10})`} clipPath="url(#footerNotesClip)">
          <TitleLines bold tkey="notesHeading" fallback="GENERAL NOTES" x={0} y={0} absX={footerLayout.notesX} absY={footerY + 2} size={8.5} lineH={10} />
          <TitleLines
            tkey="notes"
            fallback={(data.title.generalNotes ?? []).slice(0, 3).map((n, i) => `${i + 1}) ${n}`).join("\n")}
            x={0} y={15} absX={footerLayout.notesX} absY={footerY + 17} size={7.5} lineH={11}
          />
        </g>
        {config.legend.visible && <g transform={`translate(${footerLayout.legendX + config.legend.dx} ${footerY + 10 + config.legend.dy})`} clipPath={config.legend.dx === 0 && config.legend.dy === 0 ? "url(#footerLegendClip)" : undefined} fontSize={config.legend.textSize} style={{ cursor: "move" }} onPointerDown={(e) => { onSelectText?.("legend:legend"); startAnnotationDrag(e, "legend", "legend", config.legend.dx, config.legend.dy); }} onDoubleClick={(e) => { e.stopPropagation(); beginEdit("legend", "legend", footerLayout.legendX + config.legend.dx, footerY + config.legend.dy, [config.legend.title], config.legend.textSize); }}>
          {selectedTextKey === "legend:legend" && <rect x={-6} y={-11} width={Math.min(300, footerLayout.legendW)} height={20 + config.legend.items.length * 15} fill="none" stroke="#059669" strokeWidth={0.8} />}
          <text fontWeight={700} fontSize={config.legend.textSize + 0.5}>{config.legend.title}</text>
          {config.legend.items.map((item, i) => <g key={item.id}><LegendGlyph item={item} x={0} y={17 + i * 15} /><text x={56} y={20 + i * 15}>{item.label}</text></g>)}
        </g>}
        <g data-title-block="true" transform={`translate(${footerLayout.tbX} ${footerY})`}>
          <rect width={footerLayout.tbW} height={TITLE_H} fill="#ffffff" stroke={INK} strokeWidth={1.2} />
          <rect y={0} width={footerLayout.tbW} height={20} fill="#ffffff" stroke={INK} strokeWidth={0.6} />
          <text x={footerLayout.tbW / 2} y={14} textAnchor="middle" {...titleProps("status", data.title.status || "GENERATED FROM CURRENT PROJECT DATA", footerLayout.tbX + 10, footerY + 2, footerLayout.tbW < 330 ? 7.8 : 9)} fontWeight={config.textStyles["label:title:status"]?.weight ?? 700} fill={selectedTextKey === "label:title:status" ? "#047857" : (config.textStyles["label:title:status"]?.color ?? "#b91c1c")}>
            {titleText("status", data.title.status || "GENERATED FROM CURRENT PROJECT DATA")}
          </text>
          <TitleLines bold tkey="jobHeading" fallback="JOB DESCRIPTION" x={10} y={40} absX={footerLayout.tbX + 10} absY={footerY + 30} size={8} lineH={10} />
          <text x={footerLayout.tbW - 10} y={40} textAnchor="end" fontSize={7.5} fontWeight={700} fill="#4b5563">{sheetSizeLabel}</text>
          <text x={10} y={58} {...titleProps("project", data.title.project, footerLayout.tbX + 10, footerY + 46, footerLayout.tbW < 330 ? 12.5 : 15)} fontWeight={config.textStyles["label:title:project"]?.weight ?? 700}>{titleText("project", data.title.project)}</text>
          <TitleLines tkey="drawing" fallback={data.title.jobDescription || data.title.drawing} x={10} y={74} absX={footerLayout.tbX + 10} absY={footerY + 62} size={8.5} lineH={10} />
          <line x1={0} y1={84} x2={footerLayout.tbW} y2={84} stroke={INK} strokeWidth={0.6} />
          <line x1={footerLayout.tbCol1} y1={84} x2={footerLayout.tbCol1} y2={112} stroke={INK} strokeWidth={0.6} />
          <line x1={footerLayout.tbCol2} y1={84} x2={footerLayout.tbCol2} y2={112} stroke={INK} strokeWidth={0.6} />
          <TitleLines tkey="dateHeading" fallback="DATE" x={8} y={95} absX={footerLayout.tbX + 8} absY={footerY + 86} size={7} lineH={9} />
          <TitleLines tkey="date" fallback={data.title.date} x={8} y={107} absX={footerLayout.tbX + 8} absY={footerY + 97} size={8.5} lineH={10} />
          <TitleLines tkey="scaleHeading" fallback="SCALE" x={footerLayout.tbCol1 + 6} y={95} absX={footerLayout.tbX + footerLayout.tbCol1 + 6} absY={footerY + 86} size={7} lineH={9} />
          <TitleLines tkey="scale" fallback={profileScaleLabel} x={footerLayout.tbCol1 + 6} y={107} absX={footerLayout.tbX + footerLayout.tbCol1 + 6} absY={footerY + 97} size={8} lineH={10} />
          <TitleLines tkey="pageHeading" fallback="PAGE" x={footerLayout.tbCol2 + 6} y={95} absX={footerLayout.tbX + footerLayout.tbCol2 + 6} absY={footerY + 86} size={7} lineH={9} />
          <TitleLines tkey="page" fallback={data.title.sheet} x={footerLayout.tbCol2 + 6} y={107} absX={footerLayout.tbX + footerLayout.tbCol2 + 6} absY={footerY + 97} size={8.5} lineH={10} />
        </g>
      </g>
      {config.freeTexts.map((t) => <TextBox key={t.id} x={t.x} y={t.y} lines={t.text.split("\n")} size={config.draw.annotationSize} fill="#ffffff" stroke="#b0b0b0" {...annoProps("free", t.id, t.x, t.y, t.text.split("\n"), config.draw.annotationSize)} />)}
      {editing && <foreignObject x={editing.x} y={editing.y} width={Math.max(140, editing.w + 20)} height={Math.max(28, editing.h + 12)}>
        <textarea
          autoFocus
          defaultValue={editing.value}
          onPointerDown={(e) => e.stopPropagation()}
          onBlur={(e) => { onEditAnnotation?.(editing.kind, editing.key, e.target.value); setEditing(null); }}
          onKeyDown={(e) => { if (e.key === "Escape") { e.preventDefault(); setEditing(null); } if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) (e.target as HTMLTextAreaElement).blur(); }}
          style={{ width: "100%", height: "100%", font: `${config.draw.annotationSize}px ${F}`, border: "1px solid #059669", background: "#ffffff", color: INK, padding: 3, resize: "none", boxSizing: "border-box" }}
        />
      </foreignObject>}
    </g>
  </svg>;
});
