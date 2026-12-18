import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import { lineTables, type LineAnalysis } from '@/lib/pole-design/line-analysis';
import type { StructureImage } from '@/lib/pole-design/viewport-capture';
import { drawStructureVisuals } from './structure-diagram';

export function buildLineAnalysisPdf(r: LineAnalysis, images = new Map<string, StructureImage | null>()) {
  const doc = new jsPDF({ unit: 'pt', format: 'letter', orientation: 'landscape' });
  const W = doc.internal.pageSize.getWidth(), H = doc.internal.pageSize.getHeight();
  const header = () => {
    doc.setFillColor(12, 18, 32).rect(0, 0, W, 60, 'F');
    doc.setFont('helvetica', 'bold').setFontSize(15).setTextColor(255).text('POLE X PRO | LINE ANALYSIS', 36, 30);
    doc.setFontSize(10).text(r.status.toUpperCase(), W - 36, 30, { align: 'right' });
    doc.setFont('helvetica', 'normal').setFontSize(8).text(`${r.structures.length} poles | ${r.spans.length} spans | Calculated checks; not complete NESC certification`, 36, 46);
  };
  header(); let y = 84;
  autoTable(doc, { startY: y, head: [['Governing element', 'Label', 'Load case', 'Usage %']], body: [
    ['Pole', r.governingPole], ['Span', r.governingSpan], ['Guy', r.governingGuy], ['Crossarm', r.governingCrossarm],
  ].map(([name, c]) => [String(name), typeof c === 'object' && c ? c.label : '—', typeof c === 'object' && c ? c.loadCase : '—', typeof c === 'object' && c && c.usage_pct !== null ? c.usage_pct.toFixed(2) : '—']),
    margin: { top: 80, bottom: 44, left: 36, right: 36 }, styles: { fontSize: 8, overflow: 'linebreak' }, rowPageBreak: 'avoid', headStyles: { fillColor: [30, 41, 59] }, willDrawPage: header });
  y = (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 28;
  const tables = lineTables(r);
  for (const t of tables) {
    if (y > H - 140) { doc.addPage(); header(); y = 84; }
    doc.setTextColor(30, 41, 59).setFont('helvetica', 'bold').setFontSize(11).text(t.title, 36, y);
    const colWidth = (W - 72) / t.head.length;
    autoTable(doc, { startY: y + 10, head: [t.head], body: t.rows.map(row => row.map(v => v == null ? '—' : typeof v === 'number' ? v.toFixed(2) : String(v))),
      margin: { top: 80, bottom: 44, left: 36, right: 36 }, pageBreak: 'auto', rowPageBreak: 'avoid',
      styles: { fontSize: 7, cellPadding: 4, overflow: 'linebreak' }, headStyles: { fillColor: [30, 41, 59] },
      columnStyles: Object.fromEntries(t.head.map((_, i) => [i, { cellWidth: colWidth }])), willDrawPage: header,
      didParseCell: d => { if (d.cell.raw === 'FAIL') d.cell.styles.textColor = [220, 38, 38]; if (d.cell.raw === 'PASS') d.cell.styles.textColor = [22, 163, 74]; } });
    y = (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 28;
  }
  doc.addPage(); header();
  autoTable(doc, { startY: 84, head: [['Validation and analysis scope']], body: [
    ['Missing inputs fail validation, not an overload conclusion. Wire resultant uses entered horizontal tension plus wind/gravity endpoint loads; no temperature-dependent tension solver.'],
    ['Guys use independent directional conservative demand; no equal load sharing, pole relief, anchor soil/holding or pretension analysis. Crossarms: two cantilever branches, combined bending only; shear/torsion/bolts not evaluated.'],
    ...r.issues.map(i => [i]),
  ], styles: { fontSize: 8, overflow: 'linebreak' }, margin: { top: 80, bottom: 44, left: 36, right: 36 }, rowPageBreak: 'avoid', willDrawPage: header });
  for (const { pole, report } of r.structures) {
    doc.addPage(); header(); doc.setTextColor(30, 41, 59).setFontSize(11).text(`${pole.label} | ${report.overall.toUpperCase()}`, 36, 84);
    drawStructureVisuals(doc, pole, report.design, 98, images.get(pole.id));
  }
  const count = doc.getNumberOfPages();
  for (let i = 1; i <= count; i++) { doc.setPage(i); doc.setTextColor(100, 116, 139).setFont('helvetica', 'normal').setFontSize(8).text(`POLE X PRO | Page ${i} of ${count}`, W - 36, H - 24, { align: 'right' }); }
  return doc;
}