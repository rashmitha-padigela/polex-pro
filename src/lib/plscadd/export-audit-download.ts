import * as XLSX from 'xlsx';
import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import type { AuditReport, AuditSession } from './export-audit';
import { attributeRows } from './attributes';

const heads = ['Feature', 'Attribute', 'Value', 'Result', 'Exact reason', 'Recommended solution'];
const rows = (r: AuditReport) => r.checks.map(c => [c.feature, c.label, c.value, c.status.toUpperCase(), c.reason, c.solution]);
const historyRows = (s: AuditSession) => s.history.flatMap(e => e.changes.length ? e.changes.map(c => [e.at, e.mode, c.rowId, c.key, c.before, c.after, c.source, c.urls.join('\n'), e.beforeFailed, e.afterFailed, e.note]) : [[e.at, e.mode, '', '', '', '', '', '', e.beforeFailed, e.afterFailed, e.note]]);
export function buildAuditWorkbook(current: AuditReport, session: AuditSession) {
  const book = XLSX.utils.book_new();
  const add = (name: string, data: unknown[][]) => {
    const sheet = XLSX.utils.aoa_to_sheet(data);
    sheet['!cols'] = data[0]?.map((_, i) => ({ wch: i >= 4 ? 55 : 24 }));
    sheet['!autofilter'] = { ref: sheet['!ref'] || 'A1' };
    XLSX.utils.book_append_sheet(book, sheet, name);
  };
  add('Summary', [['POLE X PRO Export Analysis', 'Before', 'After'], ['Generated', session.before.generatedAt, current.generatedAt], ['Result', session.before.status.toUpperCase(), current.status.toUpperCase()], ['Passed', session.before.passed, current.passed], ['Failed', session.before.failed, current.failed], ['Not applicable', session.before.notApplicable, current.notApplicable], ['Scope', 'Schema/plausibility and current calculated engineering checks; not complete NESC certification.', 'Optional blank fields are not verified. No source accuracy guarantee.']]);
  add('Before', [heads, ...rows(session.before)]);
  add('After', [heads, ...rows(current)]);
  add('Remaining Errors', [heads, ...rows({ ...current, checks: current.checks.filter(c => c.status === 'fail') })]);
  add('Correction History', [['Time', 'Mode', 'Feature ID', 'Field', 'Before', 'After', 'Source', 'Source URLs', 'Before failures', 'After failures', 'Notes'], ...historyRows(session)]);
  add('Original Attributes', [['Feature ID', 'Category', 'Attribute', 'Original value'], ...attributeRows(session.original.poles, session.original.spans).flatMap(r => Object.entries(r.values).map(([k, v]) => [r.id, r.tab, k, v ?? '']))]);
  return book;
}
export function buildAuditPdf(current: AuditReport, session: AuditSession) {
  const doc = new jsPDF({ orientation: 'landscape', unit: 'pt', format: 'a4' });
  const w = doc.internal.pageSize.getWidth(), h = doc.internal.pageSize.getHeight();
  const header = () => { doc.setFont('helvetica', 'bold').setFontSize(14).text('POLE X PRO | EXPORT ANALYSIS', 32, 30); doc.setFont('helvetica', 'normal').setFontSize(8).text(`${current.generatedAt} | ${current.status.toUpperCase()} | Calculated scope only; not complete NESC certification`, 32, 46); };
  const table = (title: string, head: string[], body: (string | number)[][]) => {
    if (doc.getNumberOfPages() > 1 || title !== 'Before vs After') doc.addPage();
    header(); doc.setFontSize(11).text(title, 32, 72);
    autoTable(doc, { startY: 82, head: [head], body, margin: { top: 64, left: 32, right: 32, bottom: 38 }, styles: { fontSize: 7, overflow: 'linebreak', cellPadding: 4 }, rowPageBreak: 'avoid', willDrawPage: header });
  };
  table('Before vs After', ['Check', 'Before', 'After'], [['Result', session.before.status.toUpperCase(), current.status.toUpperCase()], ['Passed', session.before.passed, current.passed], ['Failed', session.before.failed, current.failed], ['Optional / not applicable', session.before.notApplicable, current.notApplicable], ['Accuracy scope', 'Missing inputs never assumed.', 'Schema/plausibility pass is not source certification.']]);
  table('Before | All attribute and structural checks', heads, rows(session.before));
  table('After | All attribute and structural checks', heads, rows(current));
  table('Remaining failures', heads, rows({ ...current, checks: current.checks.filter(c => c.status === 'fail') }));
  table('Correction history', ['Time / mode', 'Feature / field', 'Before', 'After', 'Source / references', 'Failed before / after'], session.history.flatMap(e => e.changes.map(c => [`${e.at} / ${e.mode}`, `${c.rowId} / ${c.key}`, c.before, c.after, `${c.source}\n${c.urls.join('\n')}`, `${e.beforeFailed} / ${e.afterFailed}`])));
  for (let i = 1; i <= doc.getNumberOfPages(); i++) { doc.setPage(i); doc.setFontSize(8).text(`POLE X PRO | ${i} / ${doc.getNumberOfPages()}`, w - 32, h - 18, { align: 'right' }); }
  return doc;
}
export function auditExcelBlob(current: AuditReport, session: AuditSession) { return new Blob([XLSX.write(buildAuditWorkbook(current, session), { type: 'array', bookType: 'xlsx' })], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }); }
export function deliverAuditBlob(blob: Blob, filename: string) {
  const file = new File([blob], filename, { type: blob.type });
  if (matchMedia('(pointer: coarse)').matches && navigator.canShare?.({ files: [file] })) { void navigator.share({ files: [file], title: filename }).catch(e => { if (e.name !== 'AbortError') download(); }); return; }
  download();
  function download() { const url = URL.createObjectURL(blob), a = document.createElement('a'); a.href = url; a.download = filename; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 30000); }
}