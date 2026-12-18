// 2D engineering elevation view — SVG-based schematic of a single pole
// with attachment locations, conductor routing, and dimension labels.

import { aboveGroundHeight, type Attachment, type PoleState } from "./types";
import { crossarmHasExplicitInsulators } from "@/lib/pole-assembly/mount-geometry";
import { guyGeometry, guyDescription } from "@/lib/pole-assembly/guy-anchor";
import { resolveGeometry } from "./insulators";


interface Props {
  pole: PoleState;
  attachments: Attachment[];
  selectedId: string | null;
  onSelect: (id: string) => void;
}

const PAD = 40;
const W = 640;
const H = 720;

export function View2D({ pole, attachments, selectedId, onSelect }: Props) {
  const above = aboveGroundHeight(pole);
  const scale = (H - PAD * 2) / above;
  const cx = W / 2;
  const groundY = H - PAD;
  const yFromTop = (ftBelowTop: number) => PAD + ftBelowTop * scale;

  const poleTopWidth = 14;
  const poleBottomWidth = 22;

  const woodFill = pole.type === "wood" ? "#a97142" : pole.type === "concrete" ? "#cbd5e1" : "#94a3b8";
  const woodStroke = pole.type === "wood" ? "#5c3a1e" : "#475569";

  return (
    <div className="w-full h-full overflow-auto bg-background">
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-full">
        {/* Sky/ground */}
        <rect x={0} y={0} width={W} height={groundY} fill="#f1f5f9" />
        <rect x={0} y={groundY} width={W} height={H - groundY} fill="#d6d3d1" />
        <line x1={0} y1={groundY} x2={W} y2={groundY} stroke="#78716c" strokeWidth={1.5} />

        {/* Pole tapered outline */}
        <polygon
          points={`${cx - poleTopWidth / 2},${PAD} ${cx + poleTopWidth / 2},${PAD} ${cx + poleBottomWidth / 2},${groundY} ${cx - poleBottomWidth / 2},${groundY}`}
          fill={woodFill}
          stroke={woodStroke}
          strokeWidth={1}
        />
        <line x1={cx - poleTopWidth / 2 - 4} y1={PAD} x2={cx + poleTopWidth / 2 + 4} y2={PAD} stroke={woodStroke} strokeWidth={2} />

        {/* Height dimension */}
        <g stroke="#0f172a" strokeWidth={0.8}>
          <line x1={W - PAD} y1={PAD} x2={W - PAD} y2={groundY} />
          <line x1={W - PAD - 5} y1={PAD} x2={W - PAD + 5} y2={PAD} />
          <line x1={W - PAD - 5} y1={groundY} x2={W - PAD + 5} y2={groundY} />
        </g>
        <text x={W - PAD - 6} y={(PAD + groundY) / 2} textAnchor="end" fontSize={10} fontWeight={600} fill="#0f172a" fontFamily="var(--font-mono)">
          {above.toFixed(1)} ft
        </text>

        {/* Attachments — stagger text vertically when devices sit close together */}
        {(() => {
          const usedYs: number[] = [];
          return attachments.map((a) => {
            const y = yFromTop(a.heightFromTop);
            let labelY = y + 3;
            while (usedYs.some((uy) => Math.abs(uy - labelY) < 11)) labelY += 11;
            usedYs.push(labelY);
            const isSel = a.id === selectedId;
            return renderAttachment2D(a, attachments, cx, y, labelY, scale, isSel, () => onSelect(a.id), pole);
          });
        })()}

        {/* Conductor lines */}
        {attachments.filter((a) => a.kind === "conductor").map((c) => {
          const yTop = yFromTop(Number(c.props.heightFromTop_override) || 0);
          const y = yFromTop(Number(c.props.approxHeight || 5));
          const span = 240;
          const sagPx = Math.min(60, (Number(c.props.sag_ft) || 1) * scale);
          const x1 = cx + 10;
          const x2 = cx + 10 + span;
          const midX = (x1 + x2) / 2;
          const midY = y + sagPx;
          return (
            <g key={"c-" + c.id}>
              <path
                d={`M ${x1} ${y} Q ${midX} ${midY} ${x2} ${y}`}
                stroke={String(c.props.color || "#111827")}
                strokeWidth={2}
                fill="none"
              />
              <text x={midX} y={midY + 12} textAnchor="middle" fontSize={8.5} fill="#334155" fontFamily="var(--font-mono)">
                {c.name} sag {(Number(c.props.sag_ft) || 1).toFixed(1)}ft
              </text>
              {/* suppress y-unused warning */}
              <line x1={0} y1={yTop} x2={0} y2={yTop} opacity={0} />
            </g>
          );
        })}

        {/* Ground clearance ref line for primary conductor */}
        <line x1={PAD} y1={groundY - 18.5 * scale} x2={W - PAD} y2={groundY - 18.5 * scale} stroke="#0057D9" strokeDasharray="4 4" strokeWidth={0.7} opacity={0.5} />
        <text x={PAD + 4} y={groundY - 18.5 * scale - 4} fontSize={8.5} fill="#0057D9" fontFamily="var(--font-mono)">
          Min primary clearance 18.5 ft (NESC 232)
        </text>

        {/* Legend */}
        <g transform={`translate(${PAD}, ${H - 30})`}>
          <text fontSize={9.5} fill="#334155" fontFamily="var(--font-mono)">
            2D Elevation · {pole.type.toUpperCase()} · {pole.poleClass} · {pole.height_ft} ft
          </text>
        </g>
      </svg>
    </div>
  );
}

function renderAttachment2D(a: Attachment, all: Attachment[], cx: number, y: number, labelY: number, scale: number, isSel: boolean, onClick: () => void, pole: PoleState) {
  const strokeSel = isSel ? "#0057D9" : "#334155";
  const swSel = isSel ? 2 : 1;
  switch (a.kind) {
    case "crossarm": {
      const size = Number(a.props.size_ft) || 8;
      const w = size * scale * 0.5;
      // One-sided (davit) arms shift toward their recorded side.
      cx = cx + (Number(a.props.armCenterOffset_ft) || 0) * scale * 0.5;
      const legacyQty = a.props.armSlots === undefined && Number(a.props.insulatorQty ?? 0) > 0 && !crossarmHasExplicitInsulators(a, all)
        ? Number(a.props.insulatorQty)
        : 0;
      return (
        <g key={a.id} onClick={onClick} className="cursor-pointer">
          <rect x={cx - w / 2} y={y - 3} width={w} height={6} fill="#a97142" stroke={strokeSel} strokeWidth={swSel} />
          {/* legacy implicit insulators only; manual standalone arms draw none */}
          {Array.from({ length: legacyQty }).map((_, i, arr) => {
            const t = arr.length === 1 ? 0 : (i / (arr.length - 1)) * 2 - 1;
            const ix = cx + (w / 2) * 0.85 * t;
            return <circle key={i} cx={ix} cy={y - 7} r={3} fill="#f3f4f6" stroke="#334155" />;
          })}
          <text x={cx + w / 2 + 6} y={labelY} fontSize={9} fill="#334155" fontFamily="var(--font-mono)">{a.name}</text>
        </g>
      );
    }
    case "insulator": {
      // Catalog/unit geometry when known, generic fallback otherwise.
      const g = resolveGeometry(a.props);
      const h = Math.max(6, (g.height_in / 12) * scale);
      const w = Math.max(5, (g.diameter_in / 12) * scale);
      const top = g.hanging ? y : y - h;
      const sheds = Math.max(0, Math.min(12, g.sheds));
      const unit = a.props.assemblyUnit ? ` · ${a.props.assemblyUnit}` : "";
      return (
        <g key={a.id} onClick={onClick} className="cursor-pointer">
          <rect x={cx - w * 0.15} y={top} width={w * 0.3} height={h} fill={g.color} stroke={strokeSel} strokeWidth={swSel} />
          {Array.from({ length: sheds }).map((_, i) => (
            <line
              key={i}
              x1={cx - w / 2}
              x2={cx + w / 2}
              y1={top + (h * (i + 0.5)) / sheds}
              y2={top + (h * (i + 0.5)) / sheds}
              stroke={strokeSel}
              strokeWidth={swSel}
            />
          ))}
          <text x={cx + w / 2 + 6} y={labelY} fontSize={9} fill="#334155" fontFamily="var(--font-mono)">{a.name}{unit}</text>
        </g>
      );
    }

    case "transformer":
      return (
        <g key={a.id} onClick={onClick} className="cursor-pointer">
          <rect x={cx + 12} y={y - 8} width={16} height={22} rx={2} fill="#9ca3af" stroke={strokeSel} strokeWidth={swSel} />
          <text x={cx + 32} y={labelY} fontSize={9} fill="#334155" fontFamily="var(--font-mono)">{a.name}</text>
        </g>
      );
    case "guy": {
      const g = guyGeometry(pole, a, aboveGroundHeight(pole) - a.heightFromTop);
      if (!g.lead) return null;
      const ex = cx + g.lead * scale, ey = H - PAD - g.anchorY * scale;
      return (
        <g key={a.id} onClick={onClick} className="cursor-pointer">
          <line x1={cx} y1={y} x2={ex} y2={ey} stroke={strokeSel} strokeWidth={swSel} />
          <polygon points={`${ex - 3},${ey - 3} ${ex + 5},${ey + 3} ${ex - 1},${ey + 9}`} fill="var(--equipment-steel)" />
          <text x={cx + 10} y={labelY + 12} fontSize={9} fill="var(--sheet-ink)" fontFamily="var(--font-mono)">Guy {g.lead} ft · {guyDescription(a.props)}</text>
        </g>
      );
    }
    case "ringbolt":
      return (
        <g key={a.id} onClick={onClick} className="cursor-pointer">
          <circle cx={cx + 8} cy={y} r={3} fill="none" stroke={strokeSel} strokeWidth={swSel} />
          <text x={cx + 14} y={labelY} fontSize={9} fill="#334155" fontFamily="var(--font-mono)">{a.name}</text>
        </g>
      );
    default:
      return (
        <g key={a.id} onClick={onClick} className="cursor-pointer">
          <rect x={cx + 8} y={y - 5} width={10} height={10} fill="#4b5563" stroke={strokeSel} strokeWidth={swSel} />
          <text x={cx + 22} y={labelY} fontSize={9} fill="#334155" fontFamily="var(--font-mono)">{a.name}</text>
        </g>
      );
  }
}
