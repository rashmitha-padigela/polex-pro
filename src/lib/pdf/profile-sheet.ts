// Vector PDF export for the Profile Sheet.
//
// Draws the same engineering profile as the on-screen SVG using jsPDF's
// vector APIs (lines, rectangles, polylines, text) at any standard paper
// size. All coordinates are computed in PDF points so output stays crisp
// at any print size.

import { jsPDF } from "jspdf";
import type { PoleState, Span, ConductorClass } from "@/components/pole-designer/types";
import { aboveGroundHeight, embedDepth } from "@/components/pole-designer/types";
import type { GridConfig, StyleConfig, Annotation, TitleBlock, PinnedDim, ClearanceMode, PickedClearance } from "@/components/pole-designer/ProfileSheet";
import { conductorColor } from "@/lib/conductors";
import { DEFAULT_UNIT_FORMAT, formatClearance, formatLength, type UnitFormat } from "@/lib/units";
import type { ClearanceSurface } from "@/components/pole-designer/nesc";
import { resolveLabelLayout, type LabelBox, type LabelOffset } from "@/components/pole-designer/labelLayout";
import type { ClearanceStatus } from "@/lib/clearance";

function formatClearanceMaybe(clearance: number, required: number | null, fmt: UnitFormat): string {
  if (required == null || !Number.isFinite(clearance)) {
    return Number.isFinite(clearance) ? `${formatLength(clearance, fmt)} (REVIEW)` : "— (REVIEW)";
  }
  return formatClearance(clearance, required, fmt);
}

function statusColorRgb(status: ClearanceStatus): [number, number, number] {
  return status === "pass" ? [6, 95, 70]
    : status === "warn" ? [202, 138, 4]
    : status === "fail" ? [185, 28, 28]
    : [107, 114, 128];
}


export type PaperSize = "A4" | "A3" | "ANSI A" | "ANSI B" | "ANSI C" | "ANSI D" | "ANSI E" | "Arch D" | "Arch E";
export type Orientation = "portrait" | "landscape";

// Paper size in points (72pt = 1in).
export const PAPER: Record<PaperSize, [number, number]> = {
  "A4":     [595.28, 841.89],
  "A3":     [841.89, 1190.55],
  "ANSI A": [612, 792],       // 8.5×11
  "ANSI B": [792, 1224],      // 11×17
  "ANSI C": [1224, 1584],     // 17×22
  "ANSI D": [1584, 2448],     // 22×34
  "ANSI E": [2448, 3168],     // 34×44
  "Arch D": [1728, 2592],     // 24×36
  "Arch E": [2592, 3456],     // 36×48
};

interface SpanGeom {
  span: Span;
  fromIdx: number; toIdx: number;
  stationFrom: number; stationTo: number;
  attachFromY: number; attachToY: number;
  lowestY: number; lowestStation: number;
  groundAtLowest: number;
  clearance: number;
  required: number | null;
  status: ClearanceStatus;
}

export interface PdfCablePair {
  upperId: string; lowerId: string;
  station: number; upperY: number; lowerY: number;
  clearance: number; required: number | null;
  pass: boolean;
}

interface ExportArgs {
  poles: PoleState[];
  spans: Span[];
  stations: number[];
  spanGeoms: SpanGeom[];
  grid: GridConfig;
  style: StyleConfig;
  showNesc: boolean;
  showConductors: Record<ConductorClass, boolean>;
  annotations: Annotation[];
  titleBlock: TitleBlock;
  paperSize: PaperSize;
  orientation: Orientation;
  surface: ClearanceSurface;
  labelOffsets?: Record<string, LabelOffset>;
  pinnedDims?: PinnedDim[];
  /** Clearances the user explicitly picked on screen — only these are drawn. */
  picks?: PickedClearance[];

  /** Clearance family the user selected on screen — the PDF mirrors it. */
  clearanceMode?: ClearanceMode;
  /** Unit / decimals / tolerance formatting for clearance text. */
  unitFormat?: UnitFormat;
  /** span id → short cable name ("Cable A"), matching the on-screen sheet. */
  cableNames?: Record<string, string>;
  /** Cable-to-cable results, already filtered by the on-screen selection. */
  cablePairs?: PdfCablePair[];
  /** Upper plan-view band: lateral offsets (ft) per pole, matching `poles`. */
  plan?: { show: boolean; lat: number[]; fraction: number; mapImage?: string | null };
}



function hexToRgb(hex: string): [number, number, number] {
  const h = hex.replace("#", "");
  const n = h.length === 3
    ? h.split("").map((c) => c + c).join("")
    : h.padEnd(6, "0");
  const r = parseInt(n.slice(0, 2), 16);
  const g = parseInt(n.slice(2, 4), 16);
  const b = parseInt(n.slice(4, 6), 16);
  return [r || 0, g || 0, b || 0];
}

function sagAt(t: number, sag: number): number {
  return 4 * sag * t * (1 - t);
}

export async function exportProfilePdf(args: ExportArgs): Promise<void> {
  const {
    poles, stations, spanGeoms, grid, style, showNesc, showConductors,
    annotations, titleBlock, paperSize, orientation, surface, labelOffsets = {},
    pinnedDims = [], plan, clearanceMode, cableNames = {}, cablePairs = [], picks = [],
    unitFormat = DEFAULT_UNIT_FORMAT,
  } = args;

  const mode: ClearanceMode = clearanceMode ?? (showNesc ? "ground" : "none");
  const drawGroundClr = mode === "ground" || mode === "both";
  const drawCableClr = mode === "cable" || mode === "both";
  const nameOf = (id: string) => cableNames[id] ?? "Cable";



  const [pw, ph] = PAPER[paperSize];
  const W = orientation === "landscape" ? Math.max(pw, ph) : Math.min(pw, ph);
  const H = orientation === "landscape" ? Math.min(pw, ph) : Math.max(pw, ph);

  const doc = new jsPDF({ unit: "pt", format: [W, H], orientation });

  // Title block area at bottom. The sheet is split into an upper PLAN VIEW
  // band and a lower PROFILE VIEW grid sharing the same station axis.
  const TB_H = 90;
  const BASE_TOP = 40;
  const BOTTOM = 20 + TB_H;
  const usableH = H - BASE_TOP - BOTTOM;
  const planShown = !!plan?.show && poles.length > 0;
  const PLAN_GAP = planShown ? 26 : 0;
  const PLAN_H = planShown
    ? Math.round((usableH - PLAN_GAP) * Math.min(0.6, Math.max(0.15, plan!.fraction)))
    : 0;
  const M = { left: 44, right: 44, top: BASE_TOP + PLAN_H + PLAN_GAP, bottom: BOTTOM };
  const plotW = W - M.left - M.right;
  const plotH = H - M.top - M.bottom;

  const xOf = (st: number) => M.left + ((st - grid.hMin) / (grid.hMax - grid.hMin)) * plotW;
  const yOf = (e: number) => M.top + plotH - ((e - grid.vMin) / (grid.vMax - grid.vMin)) * plotH;


  doc.setFont("helvetica", "normal");
  doc.setFontSize(style.textSize);

  // Background
  const bg = hexToRgb(style.background);
  doc.setFillColor(bg[0], bg[1], bg[2]);
  doc.rect(0, 0, W, H, "F");

  // Grid: minor
  const vLines: number[] = [];
  for (let v = grid.vMin; v <= grid.vMax + 1e-6; v += grid.vInterval) vLines.push(v);
  const hLines: number[] = [];
  for (let h = grid.hMin; h <= grid.hMax + 1e-6; h += grid.hInterval) hLines.push(h);

  const minor = hexToRgb(style.gridMinor);
  doc.setDrawColor(minor[0], minor[1], minor[2]);
  doc.setLineWidth(0.2);
  vLines.slice(0, -1).forEach((v, i) => {
    const next = vLines[i + 1];
    for (let k = 1; k < grid.minorDivisions; k++) {
      const yv = v + ((next - v) * k) / grid.minorDivisions;
      doc.line(M.left, yOf(yv), M.left + plotW, yOf(yv));
    }
  });
  hLines.slice(0, -1).forEach((h, i) => {
    const next = hLines[i + 1];
    for (let k = 1; k < grid.minorDivisions; k++) {
      const xv = h + ((next - h) * k) / grid.minorDivisions;
      doc.line(xOf(xv), M.top, xOf(xv), M.top + plotH);
    }
  });

  // Major grid + labels
  const major = hexToRgb(style.gridMajor);
  const axis = hexToRgb(style.axisText);
  doc.setDrawColor(major[0], major[1], major[2]);
  doc.setLineWidth(0.5);
  doc.setTextColor(axis[0], axis[1], axis[2]);
  vLines.forEach((v) => {
    doc.line(M.left, yOf(v), M.left + plotW, yOf(v));
    doc.text(String(v), M.left - 4, yOf(v) + 3, { align: "right" });
    doc.text(String(v), M.left + plotW + 4, yOf(v) + 3, { align: "left" });
  });
  hLines.forEach((h) => {
    doc.line(xOf(h), M.top, xOf(h), M.top + plotH);
    doc.text(String(h), xOf(h), M.top + plotH + 12, { align: "center" });
  });

  // Frame
  doc.setDrawColor(axis[0], axis[1], axis[2]);
  doc.setLineWidth(0.8);
  doc.rect(M.left, M.top, plotW, plotH);

  // Axis labels
  doc.setFontSize(style.textSize + 1);
  doc.text("ELEVATION (FT)", 14, M.top + plotH / 2, { align: "center", angle: 90 });
  doc.text("ELEVATION (FT)", W - 14, M.top + plotH / 2, { align: "center", angle: -90 });
  doc.text("STATION (FT)", M.left + plotW / 2, H - TB_H - 4, { align: "center" });
  doc.setFontSize(style.textSize);
  doc.text("PROFILE VIEW", M.left + 8, M.top + 14);

  // ---- PLAN VIEW band (upper half of the sheet) ----
  if (planShown) {
    const py0 = BASE_TOP, py1 = BASE_TOP + PLAN_H;
    const lat = plan!.lat;
    const minL = Math.min(0, ...lat), maxL = Math.max(0, ...lat);
    const mid = (minL + maxL) / 2;
    const ftPerPt = (grid.hMax - grid.hMin) / Math.max(1, plotW);
    const bandFt = Math.max(PLAN_H * ftPerPt, (maxL - minL) * 1.35 + 20);
    const yOfLat = (l: number) => (py0 + py1) / 2 + ((l - mid) / bandFt) * PLAN_H;

    // Basemap imagery — identical bitmap to the on-screen plan band.
    if (plan?.mapImage) {
      try {
        doc.addImage(plan.mapImage, "PNG", M.left, py0, plotW, PLAN_H, undefined, "FAST");
      } catch {
        /* image unusable — fall through to the schematic plan */
      }
    }

    // Frame + faint station grid so both views share the same stationing.
    doc.setDrawColor(minor[0], minor[1], minor[2]);
    doc.setLineWidth(0.2);
    hLines.forEach((h) => doc.line(xOf(h), py0, xOf(h), py1));

    doc.setDrawColor(axis[0], axis[1], axis[2]);
    doc.setLineWidth(0.8);
    doc.rect(M.left, py0, plotW, PLAN_H);
    doc.setFontSize(style.textSize);
    doc.setTextColor(axis[0], axis[1], axis[2]);
    doc.text("PLAN VIEW", M.left + 8, py0 + 14);

    // Spans in plan.
    spanGeoms.forEach((g) => {
      if (!showConductors[g.span.conductorType]) return;
      const c = hexToRgb(g.span.color || conductorColor(g.span.size));
      doc.setDrawColor(c[0], c[1], c[2]);
      doc.setLineWidth(style.lineWidth);
      doc.line(
        xOf(g.stationFrom), yOfLat(lat[g.fromIdx] ?? 0),
        xOf(g.stationTo), yOfLat(lat[g.toIdx] ?? 0),
      );
    });

    // Poles in plan + labels.
    poles.forEach((p, i) => {
      const cx = xOf(stations[i]), cy = yOfLat(lat[i] ?? 0);
      const pc = hexToRgb(style.poleColor);
      doc.setFillColor(pc[0], pc[1], pc[2]);
      doc.circle(cx, cy, 3, "F");
      doc.setFontSize(style.textSize - 1);
      doc.setTextColor(axis[0], axis[1], axis[2]);
      doc.text(p.label || `P${i + 1}`, cx + 5, cy - 4);
    });

    // Plan scale bar (one grid interval).
    const barFt = grid.hInterval;
    const bx0 = M.left + 12, by = py1 - 14;
    doc.setDrawColor(axis[0], axis[1], axis[2]);
    doc.setLineWidth(0.8);
    doc.line(bx0, by, bx0 + barFt / ftPerPt, by);
    doc.line(bx0, by - 3, bx0, by + 3);
    doc.line(bx0 + barFt / ftPerPt, by - 3, bx0 + barFt / ftPerPt, by + 3);
    doc.setFontSize(style.textSize - 1);
    doc.text(`${barFt} ft`, bx0 + barFt / ftPerPt + 5, by + 3);
  }


  // Ground profile
  if (poles.length >= 2) {
    const gnd = hexToRgb(style.ground);
    doc.setDrawColor(gnd[0], gnd[1], gnd[2]);
    doc.setLineWidth(style.lineWidth + 0.4);
    for (let i = 0; i < poles.length - 1; i++) {
      doc.line(
        xOf(stations[i]), yOf(poles[i].groundElevation_ft ?? 0),
        xOf(stations[i + 1]), yOf(poles[i + 1].groundElevation_ft ?? 0),
      );
    }
  }

  // ---- Smart layout: pole callouts + clearance boxes ----
  const CALLOUT_W = 150, CALLOUT_LINES = 5, CALLOUT_H = 12 + CALLOUT_LINES * 11;
  const CLR_W = 110, CLR_H = 30;
  const clampBox = { xMin: M.left + 2, xMax: M.left + plotW - 2,
                     yMin: M.top + 2, yMax: M.top + plotH - 2 };
  const boxes: LabelBox[] = [];
  poles.forEach((p, i) => {
    const st = stations[i];
    const gndE = p.groundElevation_ft ?? 0;
    boxes.push({
      id: `pole:${p.id}`,
      anchorX: xOf(st), anchorY: yOf(gndE),
      x: xOf(st) - CALLOUT_W / 2, y: yOf(gndE) + 20,
      width: CALLOUT_W, height: CALLOUT_H,
      priority: 100 - i, clamp: clampBox,
    });
  });
  spanGeoms.forEach((g) => {
    boxes.push({
      id: `clr:${g.span.id}`,
      anchorX: xOf(g.lowestStation), anchorY: yOf(g.lowestY),
      x: xOf(g.lowestStation) - CLR_W / 2, y: yOf(g.lowestY) - 34,
      width: CLR_W, height: CLR_H,
      priority: 50, clamp: clampBox,
    });
  });
  const resolved = resolveLabelLayout(boxes, labelOffsets, { padding: 4 });
  const byId = new Map(resolved.map((r) => [r.id, r]));

  // Poles + callouts
  const pole = hexToRgb(style.poleColor);
  const cbg = hexToRgb(style.calloutBg);
  const ctxt = hexToRgb(style.calloutText);
  poles.forEach((p, i) => {
    const st = stations[i];
    const gndE = p.groundElevation_ft ?? 0;
    const top = gndE + aboveGroundHeight(p);
    doc.setDrawColor(pole[0], pole[1], pole[2]);
    doc.setLineWidth(style.poleWidth);
    doc.line(xOf(st), yOf(gndE), xOf(st), yOf(top));
    doc.line(xOf(st) - 6, yOf(gndE), xOf(st) + 6, yOf(gndE));

    const lbl = byId.get(`pole:${p.id}`);
    if (!lbl) return;
    const lines = [
      `POLE #${i + 1} — ${p.label}`,
      `STRUCTURE: ${p.type.toUpperCase()} ${p.poleClass}`,
      `STATION = ${st.toFixed(2)}`,
      `TOTAL LENGTH = ${p.height_ft.toFixed(1)} ft`,
      `HT (GND-TOP) = ${aboveGroundHeight(p).toFixed(1)} ft`,
      `EMBED = ${embedDepth(p).toFixed(1)} ft`,
      `ELE = ${gndE.toFixed(2)}`,
    ];
    const bx = lbl.finalX, by = lbl.finalY, bw = lbl.width, bh = lbl.height;
    if (lbl.moved) {
      doc.setDrawColor(axis[0], axis[1], axis[2]);
      doc.setLineWidth(0.4);
      doc.line(xOf(st), yOf(gndE) + 8, Math.max(bx + 6, Math.min(bx + bw - 6, xOf(st))), by);
    }
    doc.setFillColor(cbg[0], cbg[1], cbg[2]);
    doc.setDrawColor(axis[0], axis[1], axis[2]);
    doc.setLineWidth(0.4);
    doc.rect(bx, by, bw, bh, "FD");
    doc.setTextColor(ctxt[0], ctxt[1], ctxt[2]);
    doc.setFontSize(style.textSize - 1);
    lines.forEach((ln, li) => {
      if (li === 0) doc.setFont("helvetica", "bold");
      else doc.setFont("helvetica", "normal");
      doc.text(ln, bx + 4, by + 10 + li * 11);
    });
    doc.setFont("helvetica", "normal");
  });

  // Span length dimensions
  doc.setTextColor(axis[0], axis[1], axis[2]);
  doc.setFontSize(style.textSize);
  doc.setFont("helvetica", "bold");
  for (let i = 1; i < poles.length; i++) {
    const mid = (stations[i - 1] + stations[i]) / 2;
    doc.text((stations[i] - stations[i - 1]).toFixed(2),
      xOf(mid), M.top + 18, { align: "center" });
  }
  doc.setFont("helvetica", "normal");

  // Conductor sag curves
  spanGeoms.forEach((g) => {
    if (!showConductors[g.span.conductorType]) return;
    const c = hexToRgb(g.span.color || conductorColor(g.span.size));
    doc.setDrawColor(c[0], c[1], c[2]);
    doc.setLineWidth(style.lineWidth);
    const N = 40;
    let px = xOf(g.stationFrom);
    let py = yOf(g.attachFromY);
    for (let k = 1; k <= N; k++) {
      const t = k / N;
      const chord = g.attachFromY + (g.attachToY - g.attachFromY) * t;
      const y = chord - sagAt(t, g.span.sag_ft);
      const st = g.stationFrom + (g.stationTo - g.stationFrom) * t;
      const nx = xOf(st), ny = yOf(y);
      doc.line(px, py, nx, ny);
      px = nx; py = ny;
    }
  });

  // Cable → ground clearances (drawn only when the user selected them).
  if (drawGroundClr) {
    doc.setFontSize(style.textSize);
    spanGeoms.forEach((g) => {
      const status: ClearanceStatus = g.status;
      const col = status === "pass" ? [6, 95, 70] : status === "warn" ? [202, 138, 4] : status === "fail" ? [185, 28, 28] : [107, 114, 128];
      const lbl = byId.get(`clr:${g.span.id}`);
      if (!lbl) return;
      const ax = xOf(g.lowestStation);
      const bx = lbl.finalX, by = lbl.finalY, bw = lbl.width, bh = lbl.height;
      // Anchor drop line (cable → ground)
      doc.setDrawColor(col[0], col[1], col[2]);
      doc.setLineWidth(0.4);
      doc.setLineDashPattern(status === "needs_review" ? [3, 3] : [2, 2], 0);
      doc.line(ax, yOf(g.lowestY), ax, yOf(g.groundAtLowest));
      doc.setLineDashPattern([], 0);
      // Leader from anchor to label box if moved.
      if (lbl.moved) {
        const leaderX = Math.max(bx + 8, Math.min(bx + bw - 8, ax));
        const leaderY = yOf(g.lowestY) < by ? by : by + bh;
        doc.setLineDashPattern([2, 2], 0);
        doc.line(ax, yOf(g.lowestY), leaderX, leaderY);
        doc.setLineDashPattern([], 0);
      }
      doc.setFillColor(255, 255, 255);
      doc.rect(bx, by, bw, bh, "FD");
      doc.setTextColor(col[0], col[1], col[2]);
      doc.setFont("helvetica", "bold");
      doc.text(`${nameOf(g.span.id)} \u2192 GND ${formatClearanceMaybe(g.clearance, g.required, unitFormat)}`,
        bx + bw / 2, by + bh / 2 + 3, { align: "center" });
      doc.setFont("helvetica", "normal");
    });
  }

  // Cable → cable vertical dimensions (drawn only when selected).
  if (drawCableClr) {
    doc.setFontSize(style.textSize);
    cablePairs.forEach((p) => {
      const status: ClearanceStatus = p.required == null ? "needs_review" : p.pass ? "pass" : "fail";
      const col = statusColorRgb(status);
      const xm = xOf(p.station);
      const yU = yOf(p.upperY), yL = yOf(p.lowerY);
      doc.setDrawColor(col[0], col[1], col[2]);
      doc.setLineWidth(0.6);
      doc.line(xm, yU, xm, yL);
      doc.line(xm - 4, yU, xm + 4, yU);
      doc.line(xm - 4, yL, xm + 4, yL);
      doc.setTextColor(col[0], col[1], col[2]);
      doc.setFont("helvetica", "bold");
      doc.text(`${nameOf(p.upperId)} \u2192 ${nameOf(p.lowerId)} ${formatClearanceMaybe(p.clearance, p.required, unitFormat)}`,
        xm + 6, (yU + yL) / 2 + 3);
      doc.setFont("helvetica", "normal");
    });
  }

  // User-picked clearances — exactly what was clicked on screen, nothing more.
  picks.forEach((pk) => {
    const status: ClearanceStatus = pk.required == null ? "needs_review" : pk.pass ? "pass" : "fail";
    const col = statusColorRgb(status);
    const xm = xOf(pk.station);
    const yU = yOf(pk.upperY), yL = yOf(pk.lowerY);
    doc.setDrawColor(col[0], col[1], col[2]);
    doc.setFillColor(col[0], col[1], col[2]);
    doc.setLineWidth(0.8);
    doc.line(xm, yU, xm, yL);
    // Arrowheads pointing outward at both ends of the dimension line.
    doc.triangle(xm, yU, xm - 2.6, yU + 7, xm + 2.6, yU + 7, "F");
    doc.triangle(xm, yL, xm - 2.6, yL - 7, xm + 2.6, yL - 7, "F");
    // Witness lines.
    doc.setLineWidth(0.4);
    doc.line(xm - 7, yU, xm + 7, yU);
    doc.line(xm - 7, yL, xm + 7, yL);
    const reqText = pk.required != null ? `req ${formatLength(pk.required, unitFormat)}` : "REVIEW";
    const txt = pk.label ?? `${pk.upperLabel} \u2192 ${pk.lowerLabel} ${formatClearanceMaybe(pk.clearance, pk.required, unitFormat)} (${reqText}) ${pk.required == null ? "REVIEW" : pk.pass ? "OK" : "FAIL"}`;
    doc.setFontSize(style.textSize);
    doc.setFont("helvetica", "bold");
    const tw = doc.getTextWidth(txt) + 8;
    const ty = (yU + yL) / 2;
    doc.setFillColor(255, 255, 255);
    doc.setLineWidth(0.4);
    doc.rect(xm + 9, ty - 7, tw, 14, "FD");
    doc.setTextColor(col[0], col[1], col[2]);
    doc.text(txt, xm + 13, ty + 3);
    doc.setFont("helvetica", "normal");
  });



  // Annotations
  annotations.forEach((a) => {
    const col = hexToRgb(a.color ?? "#dc2626");
    doc.setFillColor(col[0], col[1], col[2]);
    doc.circle(xOf(a.x), yOf(a.y), 2.5, "F");
    doc.setTextColor(col[0], col[1], col[2]);
    doc.setFontSize(style.textSize);
    doc.text(a.text, xOf(a.x) + 5, yOf(a.y) - 3);
  });

  // Pinned dimensions — match on-screen green markers 1:1 so what the user
  // sees in the profile viewer is what ends up on the printed sheet.
  pinnedDims.forEach((pd) => {
    const xm = xOf(pd.station);
    const items: Array<{ y: number; label: string; color: [number, number, number] }> = [
      ...pd.rows.map((r) => ({ y: r.y, label: r.label, color: hexToRgb(r.color) })),
      { y: pd.ground, label: "GROUND", color: hexToRgb("#78350f") as [number, number, number] },
    ];
    // Vertical guide line.
    doc.setDrawColor(5, 150, 105);
    doc.setLineWidth(0.6);
    doc.setLineDashPattern([3, 2], 0);
    doc.line(xm, yOf(items[0].y), xm, yOf(pd.ground));
    doc.setLineDashPattern([], 0);
    // Dots + labels.
    doc.setFontSize(style.textSize - 1);
    items.forEach((it) => {
      doc.setFillColor(it.color[0], it.color[1], it.color[2]);
      doc.circle(xm, yOf(it.y), 1.8, "F");
      doc.setTextColor(6, 78, 59);
      doc.setFont("helvetica", "bold");
      doc.text(`${it.label} ${formatLength(it.y, unitFormat)}`, xm + 5, yOf(it.y) + 3);
    });
    // Dimension chain on the left side.
    for (let k = 0; k < items.length - 1; k++) {
      const a = items[k], b = items[k + 1];
      const ya = yOf(a.y), yb = yOf(b.y);
      const midY = (ya + yb) / 2;
      doc.setDrawColor(5, 150, 105);
      doc.setLineWidth(0.5);
      doc.line(xm - 22, ya, xm - 22, yb);
      doc.line(xm - 26, ya, xm - 18, ya);
      doc.line(xm - 26, yb, xm - 18, yb);
      doc.setFillColor(255, 255, 255);
      doc.rect(xm - 60, midY - 6, 38, 12, "FD");
      doc.setTextColor(6, 95, 70);
      doc.setFontSize(style.textSize - 2);
      doc.text(formatLength(a.y - b.y, unitFormat), xm - 41, midY + 3, { align: "center" });
    }
    // Station header.
    doc.setTextColor(6, 95, 70);
    doc.setFontSize(style.textSize);
    doc.setFont("helvetica", "bold");
    doc.text(`STA ${pd.station.toFixed(2)}'`, xm, M.top - 2, { align: "center" });
    doc.setFont("helvetica", "normal");
  });


  // Title block
  const tbY = H - TB_H - 10;
  doc.setDrawColor(axis[0], axis[1], axis[2]);
  doc.setLineWidth(0.8);
  doc.setFillColor(245, 245, 245);
  doc.rect(M.left, tbY, plotW, TB_H, "FD");

  // Sub-cells
  const colW = plotW / 5;
  for (let i = 1; i < 5; i++) {
    doc.line(M.left + colW * i, tbY, M.left + colW * i, tbY + TB_H);
  }
  doc.line(M.left, tbY + TB_H / 2, M.left + plotW, tbY + TB_H / 2);

  const cells: [string, string][][] = [
    [["COMPANY", titleBlock.company], ["ENGINEER", titleBlock.engineer]],
    [["PROJECT", titleBlock.project], ["DATE", titleBlock.date]],
    [["DWG NO.", titleBlock.drawingNumber], ["REV", titleBlock.revision]],
    [["SCALE", titleBlock.scaleNote], ["SURFACE", surface.replace(/_/g, " ")]],
    [["PAPER", `${paperSize} ${orientation}`], ["SPANS / POLES", `${spanGeoms.length} / ${poles.length}`]],
  ];
  cells.forEach((col, ci) => {
    col.forEach(([label, value], ri) => {
      const cx = M.left + colW * ci + 6;
      const cy = tbY + (TB_H / 2) * ri + 12;
      doc.setFontSize(7);
      doc.setTextColor(120, 120, 120);
      doc.text(label, cx, cy);
      doc.setFontSize(11);
      doc.setTextColor(axis[0], axis[1], axis[2]);
      doc.setFont("helvetica", "bold");
      doc.text(value, cx, cy + 16);
      doc.setFont("helvetica", "normal");
    });
  });

  const filename = `${titleBlock.drawingNumber || "profile-sheet"}-${Date.now()}.pdf`;
  doc.save(filename);
}
