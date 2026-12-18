// Automatic SVG crossing annotations, schedule table, and crossing elevation diagram.
// Rendering is kept separate from all existing plan, profile, clearance and annotation layers.
import type { CrossingClearance } from "@/lib/plan-profile/crossings";
import type { AutoClearanceStatus } from "@/lib/plan-profile/clearances";
import { profileCrossingStations } from "@/lib/plan-profile/routes";

const COLOR: Record<AutoClearanceStatus, string> = {
  pass: "var(--success)", warn: "var(--warning)", fail: "var(--destructive)", needs_review: "var(--muted-foreground)",
};
const TEXT: Record<AutoClearanceStatus, string> = { pass: "PASS", warn: "WARN", fail: "FAIL", needs_review: "NOT VERIFIED" };
const FONT = "'Helvetica Neue', Helvetica, Arial, sans-serif";

export interface PlotBounds {
  x: number;
  y: number;
  w: number;
  h: number;
}

interface CommonProps {
  crossings: CrossingClearance[];
  highlightId?: string | null;
  onSelect?(id: string): void;
  dimText(value: number): string;
  stationText(value: number): string;
}

interface PlanProps extends CommonProps {
  view: "plan";
  planX(value: number): number;
  planY(value: number): number;
  planBounds?: PlotBounds;
}

interface ProfileProps extends CommonProps {
  view: "profile";
  xOfSt(value: number): number;
  yOfEl(value: number): number;
  plotBounds?: PlotBounds;
}

type Props = PlanProps | ProfileProps;

function controlling(items: CrossingClearance[]): CrossingClearance {
  const rank: Record<AutoClearanceStatus, number> = { fail: 0, warn: 1, needs_review: 2, pass: 3 };
  return [...items].sort((a, b) => {
    const av = a.vertical_ft ?? Number.POSITIVE_INFINITY, bv = b.vertical_ft ?? Number.POSITIVE_INFINITY;
    return rank[a.status] - rank[b.status] || av - bv || a.id.localeCompare(b.id);
  })[0]!;
}

function cableSummary(label: string, voltage_kV: number | null, size?: string): string {
  const parts = [label];
  if (size && !label.toLowerCase().includes(size.toLowerCase())) parts.push(size);
  if (voltage_kV != null) parts.push(`${voltage_kV} kV`);
  return parts.join(" · ");
}

function trunc(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, Math.max(1, max - 1))}…` : text;
}

function classShort(c: CrossingClearance["upperClass"], type?: string): string {
  const t = String(type ?? "").toLowerCase();
  if (t === "communication" || t === "comm") return "C";
  if (c === "transmission") return "T";
  if (c === "distribution") return "D";
  return "?";
}

interface BoxRect { x: number; y: number; w: number; h: number }

function boxesOverlap(a: BoxRect, b: BoxRect, gap = 6): boolean {
  return !(a.x + a.w + gap <= b.x || b.x + b.w + gap <= a.x || a.y + a.h + gap <= b.y || b.y + b.h + gap <= a.y);
}

function clampBox(x: number, y: number, w: number, h: number, bounds?: PlotBounds): BoxRect {
  if (!bounds) return { x, y, w, h };
  const pad = 6;
  return {
    x: Math.max(bounds.x + pad, Math.min(bounds.x + bounds.w - w - pad, x)),
    y: Math.max(bounds.y + pad, Math.min(bounds.y + bounds.h - h - pad, y)),
    w,
    h,
  };
}

function placeNonOverlapping(
  candidates: Array<{ x: number; y: number }>,
  w: number,
  h: number,
  placed: BoxRect[],
  bounds?: PlotBounds,
): BoxRect {
  for (const cand of candidates) {
    const rect = clampBox(cand.x, cand.y, w, h, bounds);
    if (!placed.some((p) => boxesOverlap(rect, p))) {
      placed.push(rect);
      return rect;
    }
  }
  // Vertical nudge fallback from the first candidate
  const base = candidates[0] ?? { x: 0, y: 0 };
  for (let step = 1; step <= 6; step += 1) {
    for (const dir of [1, -1]) {
      const rect = clampBox(base.x, base.y + dir * step * (h + 8), w, h, bounds);
      if (!placed.some((p) => boxesOverlap(rect, p))) {
        placed.push(rect);
        return rect;
      }
    }
  }
  const fallback = clampBox(base.x, base.y, w, h, bounds);
  placed.push(fallback);
  return fallback;
}

function PlanCrossings({ crossings, highlightId, onSelect, dimText, planX, planY, planBounds }: PlanProps) {
  const groups = new Map<string, CrossingClearance[]>();
  for (const crossing of crossings) {
    const key = `${crossing.crossingType}:${crossing.worldX_ft.toFixed(3)}:${crossing.worldZ_ft.toFixed(3)}`;
    groups.set(key, [...(groups.get(key) ?? []), crossing]);
  }
  const placed: BoxRect[] = [];
  return <g data-layer="crossing-clearance-plan">
    {[...groups.values()].map((items, index) => {
      const c = controlling(items), x = planX(c.plan[0]), y = planY(c.plan[1]);
      const color = COLOR[c.status], selected = Boolean(highlightId && items.some((item) => item.id === highlightId));
      const kindTag = c.crossingType === "proximity" ? "PROXIMITY" : c.crossingType === "vertical_crossover" ? "CLASH" : "CROSSING";
      const value = c.vertical_ft == null
        ? `V n/a · ${TEXT[c.status]}`
        : `V ${items.length > 1 ? "MIN " : ""}${dimText(c.vertical_ft)}${c.requiredVertical_ft != null ? ` / REQ ${dimText(c.requiredVertical_ft)}` : ""} · ${TEXT[c.status]}`;
      const polesLine = `UP ${c.upperFromLabel}→${c.upperToLabel} / LOW ${c.lowerFromLabel}→${c.lowerToLabel}`;
      const elevLine = `UP EL ${c.upperElevation_ft != null ? dimText(c.upperElevation_ft) : "n/a"} · LOW EL ${c.lowerElevation_ft != null ? dimText(c.lowerElevation_ft) : "n/a"}`;
      const geomLine = c.crossingType === "proximity"
        ? `H ${dimText(c.horizontal_ft)}${c.requiredHorizontal_ft != null ? ` (REQ ${dimText(c.requiredHorizontal_ft)})` : ""} · 3D ${c.distance3d_ft != null ? dimText(c.distance3d_ft) : "n/a"}`
        : `H ${dimText(c.horizontal_ft)} · ANGLE ${c.angle_deg.toFixed(1)}° · X ${c.worldX_ft.toFixed(1)} Z ${c.worldZ_ft.toFixed(1)}`;
      const lines = [
        `X${index + 1} ${kindTag} (${c.pairCategory})${items.length > 1 ? ` · ${items.length} PAIRS` : ""}`,
        value,
        polesLine,
        elevLine,
        geomLine,
      ];
      const w = Math.max(...lines.map((line) => line.length)) * 5.05 + 14, h = lines.length * 12 + 10;
      const box = placeNonOverlapping([
        { x: x + 22, y: y - h - 18 },
        { x: x - w - 22, y: y - h - 18 },
        { x: x + 22, y: y + 18 },
        { x: x - w - 22, y: y + 18 },
      ], w, h, placed, planBounds);
      const bx = box.x, by = box.y;
      const attachX = bx >= x ? bx : bx + w;
      const attachY = by >= y ? by : by + h;
      const ux = planX(c.upperPlanPoint[0]), uy = planY(c.upperPlanPoint[1]);
      const lx = planX(c.lowerPlanPoint[0]), ly = planY(c.lowerPlanPoint[1]);
      return <g key={c.id} data-crossing-id={c.id} data-crossing-view="plan" style={{ cursor: "pointer" }} onPointerDown={(event) => { event.stopPropagation(); onSelect?.(c.id); }}>
        <title>{`${c.pairCategory}: ${c.upperFromLabel}→${c.upperToLabel} (${c.upperLabel}) over ${c.lowerFromLabel}→${c.lowerToLabel} (${c.lowerLabel}) — ${c.rule}${c.reason ? ` — ${c.reason}` : ""}`}</title>
        <line x1={x} y1={y} x2={attachX} y2={attachY} stroke={color} strokeWidth={selected ? 1.8 : 0.8} strokeDasharray="3 2" />
        {selected && [[c.upperSegment, "var(--primary)"], [c.lowerSegment, "var(--warning)"]].map(([seg, stroke], k) => {
          const sg = seg as [[number, number], [number, number]];
          return <line key={k} x1={planX(sg[0][0])} y1={planY(sg[0][1])} x2={planX(sg[1][0])} y2={planY(sg[1][1])} stroke={stroke as string} strokeWidth={5} strokeOpacity={0.45} strokeLinecap="round" pointerEvents="none" />;
        })}
        {c.crossingType === "proximity" && <g pointerEvents="none">
          <line x1={ux} y1={uy} x2={lx} y2={ly} stroke={color} strokeWidth={1.6} strokeDasharray="4 2" />
          <circle cx={ux} cy={uy} r={3.5} fill="var(--primary)" stroke="var(--surface-elevated)" strokeWidth={1} />
          <circle cx={lx} cy={ly} r={3.5} fill="var(--warning)" stroke="var(--surface-elevated)" strokeWidth={1} />
        </g>}
        <circle cx={x} cy={y} r={selected ? 16 : 12} fill="none" stroke={color} strokeWidth={1} strokeOpacity={0.55} strokeDasharray="2 2" />
        <circle cx={x} cy={y} r={selected ? 9 : 7} fill="var(--surface-elevated)" stroke={color} strokeWidth={selected ? 2.2 : 1.5} />
        <path d={`M${x - (selected ? 20 : 15)},${y} L${x - 10},${y} M${x + 10},${y} L${x + (selected ? 20 : 15)},${y} M${x},${y - (selected ? 20 : 15)} L${x},${y - 10} M${x},${y + 10} L${x},${y + (selected ? 20 : 15)}`} stroke={color} strokeWidth={1.2} />
        <circle cx={x} cy={y} r={1.8} fill={color} />
        <text x={x - 22} y={y - 12} fill="var(--primary)" fontFamily={FONT} fontSize={8} fontWeight={800}>{classShort(c.upperClass, c.upperConductorType)}</text>
        <text x={x + 16} y={y + 18} fill="var(--warning)" fontFamily={FONT} fontSize={8} fontWeight={800}>{classShort(c.lowerClass, c.lowerConductorType)}</text>
        <rect x={bx} y={by} width={w} height={h} fill="var(--surface-elevated)" stroke={color} strokeWidth={selected ? 1.8 : 0.8} />
        {lines.map((line, lineIndex) => <text key={`${lineIndex}-${line}`} x={bx + 6} y={by + 12 + lineIndex * 12} fill={lineIndex === 1 ? color : lineIndex >= 3 ? "var(--muted-foreground)" : "var(--foreground)"} fontFamily={FONT} fontSize={lineIndex <= 1 ? 8.5 : 7.8} fontWeight={lineIndex <= 1 ? 700 : 500}>{line}</text>)}
      </g>;
    })}
  </g>;
}

function ProfileCrossings({ crossings, highlightId, onSelect, dimText, stationText, xOfSt, yOfEl, plotBounds }: ProfileProps) {
  const valid = crossings.filter((c) => c.vertical_ft != null && profileCrossingStations(c) != null && c.upperElevation_ft != null && c.lowerElevation_ft != null);
  const groups = new Map<string, CrossingClearance[]>();
  for (const crossing of valid) {
    const key = `${crossing.crossingType}:${crossing.worldX_ft.toFixed(3)}:${crossing.worldZ_ft.toFixed(3)}`;
    groups.set(key, [...(groups.get(key) ?? []), crossing]);
  }
  const placed: BoxRect[] = [];
  if (plotBounds && crossings.length > 0) {
    // Reserve the top-right CrossingSchedule footprint so callout boxes avoid it.
    const schedW = Math.min(plotBounds.w - 20, 760);
    const schedH = 34 + Math.min(crossings.length, 6) * 16 + (crossings.length > 6 ? 14 : 0);
    placed.push({ x: plotBounds.x + plotBounds.w - schedW - 8, y: plotBounds.y + 8, w: schedW, h: schedH });
  }
  return <g data-layer="crossing-clearance-profile">
    {[...groups.values()].map((items, index) => {
      const c = controlling(items);
      const stations = profileCrossingStations(c);
      if (!stations || c.upperElevation_ft == null || c.lowerElevation_ft == null || c.vertical_ft == null) return null;
      const x = xOfSt(stations.upper), lowerX = xOfSt(stations.lower);
      const yTop = yOfEl(c.upperElevation_ft), yBottom = yOfEl(c.lowerElevation_ft), color = COLOR[c.status];
      const selected = Boolean(highlightId && items.some((item) => item.id === highlightId));
      const header = `X${index + 1} ${c.crossingType === "proximity" ? "PROXIMITY" : "CROSSING"} (${c.pairCategory}) · ${TEXT[c.status]}`;
      const clrLine = `V-CLR ${items.length > 1 ? "MIN " : ""}${dimText(c.vertical_ft)}${c.requiredVertical_ft != null ? ` / REQ ${dimText(c.requiredVertical_ft)}` : ""} · H ${dimText(c.horizontal_ft)}${c.crossingType === "proximity" && c.distance3d_ft != null ? ` · 3D ${dimText(c.distance3d_ft)}` : ""}`;
      const upLine = `UP: ${c.upperFromLabel}→${c.upperToLabel} (${trunc(cableSummary(c.upperLabel, c.upperVoltage_kV, c.upperSize), 26)}) · EL ${dimText(c.upperElevation_ft)}`;
      const lowLine = `LOW: ${c.lowerFromLabel}→${c.lowerToLabel} (${trunc(cableSummary(c.lowerLabel, c.lowerVoltage_kV, c.lowerSize), 26)}) · EL ${dimText(c.lowerElevation_ft)}`;
      const locLine = stations.projected
        ? `SECTION @ STA ${stationText(stations.upper)} · OTHER ALIGNMENT PROJECTED`
        : `LOC: UP STA ${stationText(stations.upper)} · LOW STA ${stationText(stations.lower)}${items.length > 1 ? ` · ${items.length} PAIRS` : ""}`;
      const lines = [header, clrLine, upLine, lowLine, locLine];
      const w = Math.max(...lines.map((line) => line.length)) * 4.75 + 14;
      const h = lines.length * 11.5 + 10;
      const midY = (yTop + yBottom) / 2;
      const box = placeNonOverlapping([
        { x: x + 12, y: midY - h / 2 },
        { x: x - w - 12, y: midY - h / 2 },
        { x: x + 12, y: Math.max(yTop, yBottom) + 10 },
        { x: x - w - 12, y: Math.max(yTop, yBottom) + 10 },
        { x: x + 12, y: Math.min(yTop, yBottom) - h - 10 },
        { x: x - w - 12, y: Math.min(yTop, yBottom) - h - 10 },
      ], w, h, placed, plotBounds);
      const lx = box.x, ly = box.y;
      return <g key={c.id} data-crossing-id={c.id} data-crossing-view="profile" style={{ cursor: "pointer" }} onPointerDown={(event) => { event.stopPropagation(); onSelect?.(c.id); }}>
        <title>{`${c.pairCategory}: ${c.upperFromLabel}→${c.upperToLabel} (${c.upperLabel}) over ${c.lowerFromLabel}→${c.lowerToLabel} (${c.lowerLabel}). ${c.rule}. ${c.reason ?? ""}`}</title>
        <line x1={x} y1={yTop} x2={x} y2={yBottom} stroke={color} strokeWidth={selected ? 2.2 : 1.3} />
        <line x1={x - 6} y1={yTop} x2={x + 6} y2={yTop} stroke={color} />
        <line x1={x - 6} y1={yBottom} x2={x + 6} y2={yBottom} stroke={color} />
        <path d={`M${x - 4},${yTop + 7} L${x},${yTop} L${x + 4},${yTop + 7} M${x - 4},${yBottom - 7} L${x},${yBottom} L${x + 4},${yBottom - 7}`} fill="none" stroke={color} />
        <line x1={lowerX} y1={yBottom} x2={x} y2={yBottom} stroke={color} strokeDasharray="3 2" />
        <circle cx={lowerX} cy={yBottom} r={selected ? 5 : 3.5} fill="var(--surface-elevated)" stroke={color} strokeWidth={1.3} strokeDasharray="2 1" />
        <line x1={x} y1={(yTop + yBottom) / 2} x2={lx >= x ? lx : lx + w} y2={ly + h / 2} stroke={color} strokeWidth={0.8} strokeDasharray="2 2" />
        <rect x={lx} y={ly} width={w} height={h} fill="var(--surface-elevated)" stroke={color} strokeWidth={selected ? 1.6 : 0.9} />
        {lines.map((line, li) => (
          <text
            key={`${li}-${line}`}
            x={lx + 6}
            y={ly + 12 + li * 11.5}
            fill={li <= 1 ? color : li === 4 ? "var(--muted-foreground)" : "var(--foreground)"}
            fontFamily={FONT}
            fontSize={li <= 1 ? 8.3 : 7.5}
            fontWeight={li <= 1 ? 700 : 500}
          >{line}</text>
        ))}
        {c.status === "fail" && <text x={x - 5} y={Math.max(yTop, yBottom) + 15} fill={color} fontFamily={FONT} fontSize={13} fontWeight={800}>⚠</text>}
      </g>;
    })}
  </g>;
}

interface ScheduleProps {
  crossings: CrossingClearance[];
  x: number;
  y: number;
  maxWidth: number;
  maxRows?: number;
  highlightId?: string | null;
  onSelect?(id: string): void;
  dimText(value: number): string;
  stationText(value: number): string;
}

/** Engineering Crossing Clearance Schedule table rendered directly on the Profile Sheet. */
export function CrossingSchedule({
  crossings, x, y, maxWidth, maxRows = 8, highlightId, onSelect, dimText, stationText,
}: ScheduleProps) {
  if (crossings.length === 0) return null;
  const shown = crossings.slice(0, maxRows);
  const overflow = crossings.length - shown.length;
  const w = Math.min(maxWidth, 760);
  const titleH = 18;
  const headH = 16;
  const rowH = 16;
  const footerH = overflow > 0 ? 14 : 0;
  const totalH = titleH + headH + shown.length * rowH + footerH;

  const ratios = [0.04, 0.08, 0.21, 0.21, 0.11, 0.065, 0.065, 0.065, 0.065, 0.09];
  const colX: number[] = [];
  let cursor = x;
  for (const r of ratios) {
    colX.push(cursor);
    cursor += r * w;
  }
  const headers = ["#", "TYPE", "UPPER SPAN (POLES / CABLE)", "LOWER SPAN (POLES / CABLE)", "LOCATION", "UP EL", "LOW EL", "V-CLR", "REQ / H", "STATUS"];

  return <g data-layer="crossing-clearance-schedule" fontFamily={FONT}>
    <rect x={x} y={y} width={w} height={totalH} fill="var(--surface-elevated)" fillOpacity={0.96} stroke="var(--foreground)" strokeWidth={0.9} />
    <rect x={x} y={y} width={w} height={titleH} fill="var(--muted)" stroke="var(--foreground)" strokeWidth={0.6} />
    <text x={x + 6} y={y + 12} fill="var(--foreground)" fontSize={8.2} fontWeight={700}>
      {`CABLE-TO-CABLE CROSSING CLEARANCE SCHEDULE (${crossings.length} ${crossings.length === 1 ? "PAIR" : "PAIRS"})`}
    </text>
    <rect x={x} y={y + titleH} width={w} height={headH} fill="var(--surface-elevated)" stroke="var(--border)" strokeWidth={0.5} />
    {headers.map((h, i) => (
      <text key={h} x={(colX[i] ?? x) + 4} y={y + titleH + 11} fill="var(--muted-foreground)" fontSize={6.8} fontWeight={700}>{h}</text>
    ))}
    {shown.map((c, idx) => {
      const ry = y + titleH + headH + idx * rowH;
      const selected = highlightId === c.id;
      const color = COLOR[c.status];
      const activeStation = c.upperStation_ft ?? c.lowerStation_ft;
      const loc = activeStation != null
        ? `STA ${stationText(activeStation)}`
        : `X${c.worldX_ft.toFixed(0)} Z${c.worldZ_ft.toFixed(0)}`;
      const reqH = c.crossingType === "proximity"
        ? `H ${dimText(c.horizontal_ft)}`
        : c.requiredVertical_ft != null
          ? dimText(c.requiredVertical_ft)
          : "n/a";
      const cells = [
        `X${idx + 1}`,
        c.crossingType === "proximity" ? `${c.pairCategory}*` : c.pairCategory,
        trunc(`${c.upperFromLabel}→${c.upperToLabel} · ${cableSummary(c.upperLabel, c.upperVoltage_kV, c.upperSize)}`, 29),
        trunc(`${c.lowerFromLabel}→${c.lowerToLabel} · ${cableSummary(c.lowerLabel, c.lowerVoltage_kV, c.lowerSize)}`, 29),
        trunc(loc, 15),
        c.upperElevation_ft != null ? dimText(c.upperElevation_ft) : "n/a",
        c.lowerElevation_ft != null ? dimText(c.lowerElevation_ft) : "n/a",
        c.vertical_ft != null ? dimText(c.vertical_ft) : "n/a",
        reqH,
        TEXT[c.status],
      ];
      return <g key={c.id} data-crossing-row={c.id} style={{ cursor: "pointer" }} onPointerDown={(e) => { e.stopPropagation(); onSelect?.(c.id); }}>
        <title>{`${c.upperFromLabel}→${c.upperToLabel} over ${c.lowerFromLabel}→${c.lowerToLabel} · ${c.rule} · ${c.reason ?? ""}`}</title>
        <rect x={x} y={ry} width={w} height={rowH} fill={selected ? "var(--accent)" : "transparent"} stroke="var(--border)" strokeWidth={0.4} />
        {cells.map((cell, ci) => (
          <text
            key={`${c.id}-${ci}`}
            x={(colX[ci] ?? x) + 4}
            y={ry + 11}
            fill={ci === 9 ? color : "var(--foreground)"}
            fontSize={7.1}
            fontWeight={ci === 0 || ci === 7 || ci === 9 ? 700 : 400}
          >{cell}</text>
        ))}
      </g>;
    })}
    {overflow > 0 && <text x={x + 6} y={y + totalH - 4} fill="var(--muted-foreground)" fontSize={6.8}>
      {`+${overflow} additional crossing ${overflow === 1 ? "pair" : "pairs"} shown in the Crossing Clearance panel.`}
    </text>}
  </g>;
}

interface FallbackProps {
  crossings: CrossingClearance[];
  profileIssue: string;
  bounds: PlotBounds;
  highlightId?: string | null;
  onSelect?(id: string): void;
  dimText(value: number): string;
  stationText(value: number): string;
}

/**
 * Rendered inside the Profile Sheet frame when longitudinal chainage is unavailable
 * (e.g., two disconnected crossing lines) so crossing elevations, clearances, and the
 * full schedule remain visibly plotted on the Profile Sheet.
 */
export function CrossingProfileFallback({
  crossings, profileIssue, bounds, highlightId, onSelect, dimText, stationText,
}: FallbackProps) {
  const active = crossings.find((c) => c.id === highlightId) ?? controlling(crossings);
  const bannerH = 42;
  const diagW = Math.min(420, Math.max(280, bounds.w * 0.34));
  const diagX = bounds.x + 12;
  const diagY = bounds.y + bannerH + 10;
  const diagH = Math.max(120, bounds.h - bannerH - 22);
  const schedX = diagX + diagW + 14;
  const schedW = Math.max(300, bounds.x + bounds.w - schedX - 12);
  const color = COLOR[active.status];
  const hasElev = active.upperElevation_ft != null && active.lowerElevation_ft != null && active.vertical_ft != null;
  const upY = diagY + 56;
  const lowY = diagY + diagH - 58;
  const midX = diagX + diagW / 2;

  return <g data-layer="crossing-clearance-fallback" fontFamily={FONT}>
    <rect x={bounds.x} y={bounds.y} width={bounds.w} height={bounds.h} fill="var(--surface-elevated)" stroke="var(--foreground)" strokeWidth={1} />
    <rect x={bounds.x} y={bounds.y} width={bounds.w} height={bannerH} fill="var(--muted)" stroke="var(--border)" strokeWidth={0.6} />
    <text x={bounds.x + 12} y={bounds.y + 16} fill="var(--foreground)" fontSize={9.5} fontWeight={700}>
      PROFILE VIEW — CROSSING CLEARANCE SECTION
    </text>
    <text x={bounds.x + 12} y={bounds.y + 32} fill="var(--muted-foreground)" fontSize={8}>
      {`Longitudinal route chainage unavailable (${trunc(profileIssue, 125)}) — exact 3D crossing geometry plotted below.`}
    </text>

    <rect x={diagX} y={diagY} width={diagW} height={diagH} fill="var(--surface-elevated)" stroke={color} strokeWidth={1} />
    <text x={diagX + 10} y={diagY + 16} fill="var(--foreground)" fontSize={8.5} fontWeight={700}>
      {`CROSSING SECTION · ${active.pairCategory} · ${TEXT[active.status]}`}
    </text>
    <text x={diagX + 10} y={diagY + 29} fill="var(--muted-foreground)" fontSize={7.5}>
      {`Location: X ${active.worldX_ft.toFixed(2)} ft, Z ${active.worldZ_ft.toFixed(2)} ft · Angle ${active.angle_deg.toFixed(1)}°`}
    </text>

    <path d={`M${diagX + 22},${upY - 12} Q${midX},${upY + 8} ${diagX + diagW - 22},${upY - 12}`} fill="none" stroke="var(--primary)" strokeWidth={2} />
    <circle cx={midX} cy={upY - 2} r={3.5} fill="var(--primary)" />
    <text x={diagX + 14} y={upY - 16} fill="var(--foreground)" fontSize={7.6} fontWeight={700}>
      {`UPPER: ${active.upperFromLabel}→${active.upperToLabel} · ${trunc(cableSummary(active.upperLabel, active.upperVoltage_kV, active.upperSize), 34)}`}
    </text>
    <text x={diagX + diagW - 14} y={upY - 4} textAnchor="end" fill="var(--primary)" fontSize={7.8} fontWeight={700}>
      {active.upperElevation_ft != null ? `EL ${dimText(active.upperElevation_ft)}` : "EL n/a"}
    </text>

    <line x1={diagX + 32} y1={lowY} x2={diagX + diagW - 32} y2={lowY} stroke="var(--warning)" strokeWidth={2} strokeDasharray="6 3" />
    <circle cx={midX} cy={lowY} r={4} fill="var(--surface-elevated)" stroke="var(--warning)" strokeWidth={2} />
    <text x={diagX + 14} y={lowY + 15} fill="var(--foreground)" fontSize={7.6} fontWeight={700}>
      {`LOWER: ${active.lowerFromLabel}→${active.lowerToLabel} · ${trunc(cableSummary(active.lowerLabel, active.lowerVoltage_kV, active.lowerSize), 34)}`}
    </text>
    <text x={diagX + diagW - 14} y={lowY + 27} textAnchor="end" fill="var(--warning)" fontSize={7.8} fontWeight={700}>
      {active.lowerElevation_ft != null ? `EL ${dimText(active.lowerElevation_ft)}` : "EL n/a"}
    </text>

    <line x1={midX} y1={upY - 2} x2={midX} y2={lowY} stroke={color} strokeWidth={1.6} />
    <line x1={midX - 7} y1={upY - 2} x2={midX + 7} y2={upY - 2} stroke={color} />
    <line x1={midX - 7} y1={lowY} x2={midX + 7} y2={lowY} stroke={color} />
    <rect x={midX + 10} y={(upY + lowY) / 2 - 20} width={Math.min(185, diagW / 2 - 18)} height={40} fill="var(--surface-elevated)" stroke={color} strokeWidth={0.9} />
    <text x={midX + 16} y={(upY + lowY) / 2 - 7} fill={color} fontSize={8.5} fontWeight={700}>
      {hasElev ? `V-CLR: ${dimText(active.vertical_ft!)} · ${TEXT[active.status]}` : `V-CLR: n/a · ${TEXT[active.status]}`}
    </text>
    <text x={midX + 16} y={(upY + lowY) / 2 + 5} fill="var(--foreground)" fontSize={7.4}>
      {`REQ: ${active.requiredVertical_ft != null ? dimText(active.requiredVertical_ft) : "n/a"} · H: ${dimText(active.horizontal_ft)}`}
    </text>
    <text x={midX + 16} y={(upY + lowY) / 2 + 16} fill="var(--muted-foreground)" fontSize={6.8}>
      {trunc(active.rule, 32)}
    </text>

    <CrossingSchedule
      crossings={crossings}
      x={schedX}
      y={diagY}
      maxWidth={schedW}
      maxRows={Math.max(4, Math.floor((diagH - 40) / 16))}
      highlightId={highlightId}
      onSelect={onSelect}
      dimText={dimText}
      stationText={stationText}
    />
  </g>;
}

export function CrossingLayer(props: Props) {
  return props.view === "plan" ? <PlanCrossings {...props} /> : <ProfileCrossings {...props} />;
}
