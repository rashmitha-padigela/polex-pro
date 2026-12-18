import type { jsPDF } from 'jspdf';
import type { PoleState } from '@/components/pole-designer/types';
import type { StructuralDesign } from '@/lib/pole-design/structural';
import { guyGeometry, numberValue } from '@/lib/pole-design/analysis-report';
import { guyDescription } from '@/lib/pole-assembly/guy-anchor';
import type { StructureImage } from '@/lib/pole-design/viewport-capture';
import { hangingCablePoints, hangingProps, hangingSag, hangingTension, resolveHangingMount } from '@/lib/pole-design/hanging-cable';

/** Physical dimensions stay scaled; missing taper dimensions are never supplied. */
export function drawStructureVisuals(doc: jsPDF, pole: PoleState, design: StructuralDesign, y: number, image?: StructureImage | null) {
  const g = design.geometry, W = doc.internal.pageSize.getWidth(), left = 36, width = W - 72;
  const half = width / 2 - 8, height = 280;
  doc.setFont('helvetica', 'bold').setFontSize(9).setTextColor(30, 41, 59);
  doc.text('3D LIVE STRUCTURE', left, y + 12); doc.text('DIMENSIONED ELEVATION', left + half + 16, y + 12);
  if (image) {
    const scale = Math.min(half / image.width, (height - 30) / image.height);
    doc.addImage(image.dataUrl, 'PNG', left + (half - image.width * scale) / 2, y + 22, image.width * scale, image.height * scale);
  } else { doc.setFont('helvetica', 'normal').setFontSize(8); doc.text('3D capture unavailable', left + 10, y + 50); }
  const x = left + half + 16, cx = x + 80, bottom = y + height - 16;
  const scale = (height - 58) / Math.max(g.effective_ft, 1), ground = bottom - g.embed_ft * scale;
  const yy = (h: number) => ground - h * scale;
  const offset = g.topOffset_ft * scale;
  doc.setDrawColor(100, 116, 139).setLineWidth(0.6);
  doc.line(x, ground, x + half, ground);
  for (let n = 0; n < half; n += 12) doc.line(x + n, ground + 2, x + n - 5, ground + 9);
  if (g.tipDia_in && g.groundDia_in) {
    const taper = g.above_ft > 0 ? (g.groundDia_in - g.tipDia_in) / g.above_ft : 0;
    const butt = g.groundDia_in + taper * g.embed_ft;
    const tipR = g.tipDia_in / 24 * scale, buttR = butt / 24 * scale;
    doc.setFillColor(246, 248, 251);
    const topY = yy(g.above_ft), topX = cx + offset;
    doc.lines([[buttR * 2, 0], [topX + tipR - cx - buttR, topY - bottom], [-2 * tipR, 0], [cx - buttR - topX + tipR, bottom - topY]], cx - buttR, bottom, [1, 1], 'FD', true);
  } else { doc.setLineDashPattern([3, 3], 0); doc.line(cx, bottom, cx + offset, yy(g.above_ft)); doc.setLineDashPattern([], 0); }
  const annotations: { h: number; text: string }[] = [];
  const cableLabels: string[] = [];
  for (const a of pole.attachments) {
    const h = Math.max(0, g.above_ft - a.heightFromTop), ax = cx + (g.above_ft ? offset * h / g.above_ft : 0);
    if (a.kind === 'crossarm') {
      const len = numberValue(a.props.size_ft);
      if (len && len > 0) { const c = ax + (Number(a.props.armCenterOffset_ft) || 0) * scale; doc.line(c - len * scale / 2, yy(h), c + len * scale / 2, yy(h)); }
    } else if (a.kind === 'guy') {
      const gg = guyGeometry(pole, a, h); if (gg.lead && gg.lead > 0) {
        const anchor = ax + gg.lead * scale;
        if (anchor < x + half - 5) doc.line(ax, yy(h), anchor, yy(gg.anchorY));
        else { doc.setLineDashPattern([2, 2], 0); doc.line(ax, yy(h), x + half - 5, ground); doc.setLineDashPattern([], 0); }
      }
    } else if (a.kind === 'insulator') doc.circle(ax, yy(h), 1.5, 'S');
    annotations.push({ h, text: `${a.name || a.kind}: ${h.toFixed(1)} ft${a.kind === 'guy' ? `; ${guyDescription(a.props)}` : ''}` });
  }
  // Hanging cables use the same parabolic points as the 3D scene. Long remote
  // spans are horizontally shortened to stay inside the elevation panel; the
  // vertical scale and entered/derived sag remain unchanged and are labelled.
  doc.setDrawColor(180, 120, 20).setLineWidth(1);
  for (const cable of (pole.hangingCables ?? []).map(c => resolveHangingMount(c, pole.attachments ?? []))) {
    const props = hangingProps(cable);
    const sag = props ? hangingSag(cable, props.weight) : null;
    const tension = props ? hangingTension(cable, props.weight) : null;
    const points = hangingCablePoints(cable, g.above_ft, 0, 30);
    const h = g.above_ft - cable.heightFromTop_ft;
    const ax = cx + (g.above_ft ? offset * h / g.above_ft : 0);
    let shortened = false;
    if (points) {
      if (cable.mode === 'drop') {
        for (let i = 1; i < points.length; i++) doc.line(ax + 3, yy(points[i - 1].y), ax + 3, yy(points[i].y));
      } else {
        const endX = Math.min(ax + cable.distance_ft * scale, x + half - 8);
        shortened = endX < ax + cable.distance_ft * scale - 0.1;
        for (let i = 1; i < points.length; i++) {
          const t0 = (i - 1) / (points.length - 1), t1 = i / (points.length - 1);
          doc.line(ax + (endX - ax) * t0, yy(points[i - 1].y), ax + (endX - ax) * t1, yy(points[i].y));
        }
        doc.line(endX, yy(h) - 3, endX, yy(h) + 3);
        doc.setFont('helvetica', 'normal').setFontSize(6).setTextColor(146, 104, 20);
        doc.text(`sag ${sag?.toFixed(2) ?? '—'} ft | tension ${tension === null ? '—' : `${tension.toFixed(0)} lb`}`, (ax + endX) / 2, yy(h - (sag ?? 0)) - 4, { align: 'center' });
      }
    }
    cableLabels.push(`${cable.label || cable.id}: ${cable.mode === 'drop' ? 'drop' : 'span'} ${Number.isFinite(cable.distance_ft) ? cable.distance_ft.toFixed(1) : '—'} ft | sag ${sag === null ? 'unresolved' : `${sag.toFixed(2)} ft`} | tension ${tension === null ? 'unresolved' : `${tension.toFixed(0)} lb`}${shortened ? ' | horizontal extent shortened' : ''}${points ? '' : ' | geometry unavailable'}`);
  }
  doc.setDrawColor(100, 116, 139).setLineWidth(0.6);
  doc.setFont('helvetica', 'normal').setFontSize(7).setTextColor(30, 41, 59);
  // Separate annotation list prevents crowded attachment-height labels.
  const maxRows = 6;
  annotations.sort((a, b) => b.h - a.h).slice(0, maxRows).forEach((a, i) => doc.text(doc.splitTextToSize(a.text, 90)[0], x + half - 92, y + 40 + i * 12));
  if (annotations.length > maxRows) doc.text(`+${annotations.length - maxRows} in component tables`, x + half - 92, y + 40 + maxRows * 12);
  const dimension = (at: number, a: number, b: number, text: string) => {
    doc.line(at, a, at, b); doc.line(at - 3, a, at + 3, a); doc.line(at - 3, b, at + 3, b);
    doc.text(text, at - 5, (a + b) / 2, { align: 'right' });
  };
  dimension(x + 36, yy(g.above_ft), ground, `${g.above_ft.toFixed(1)} ft AGL`);
  dimension(x + 36, ground, bottom, `${g.embed_ft.toFixed(1)} ft embed`);
  doc.text(`Length ${g.total_ft.toFixed(1)} ft | cuts ${g.topCut_ft}/${g.bottomCut_ft} ft | tilt ${g.tilt_deg.toFixed(1)} deg`, x, y + height + 4, { maxWidth: half });
  doc.text(`Tip ${g.tipDia_in?.toFixed(2) ?? 'missing'} in | GL ${g.groundDia_in?.toFixed(2) ?? 'missing'} in`, x, y + height + 16, { maxWidth: half });
  let cursor = y + height + 28;
  doc.setFontSize(6.5).setTextColor(100, 116, 139);
  for (const label of cableLabels) {
    const lines = doc.splitTextToSize(label, half) as string[];
    doc.text(lines, x, cursor, { maxWidth: half });
    cursor += lines.length * 8;
  }
  return cableLabels.length ? cursor + 6 : y + height + 34;
}