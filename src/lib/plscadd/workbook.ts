import * as XLSX from 'xlsx';
import { REFERENCE, SHEETS, normalize, type CatalogEntry, type Tables, type Value } from './library-catalog';
import { attributeRows, type AttributeRow } from './attributes';
import { applyPolePropertyPatch, type PoleState, type Span } from '@/components/pole-designer/types';

const sheetTab: Record<string, AttributeRow['tab']> = { 'Wood pole connectivity': 'poles', 'Attach labels': 'joints', 'Cross Arm': 'crossarms', Vangs: 'joints', 'Insulators Clamp': 'insulators', 'Insulator Strain': 'insulators', 'Post insulator': 'insulators', 'Insulator Suspension': 'insulators', 'Guy & anchor': 'guys', Equipment: 'equipment' };
const fields: Record<string, string[]> = {
  'Wood pole connectivity': ['label', 'tipLabel', 'baseJoint', 'layoutX_ft', 'layoutZ_ft', 'groundElevation_ft', 'inclinX_deg', 'inclinY_deg', 'propertySet', 'materialPropertySet', 'attachLabels', 'pushBrace', 'baseConnect', 'embedPercent', 'embedConstant_ft', 'topCut_ft', 'bottomCut_ft'],
  'Attach labels': ['name', 'heightFromTop', 'globalZ_ft', 'holeDiameter_in', 'holeAzimuth_deg'],
  'Cross Arm': ['name', 'propertySet', 'rotation_deg', 'tilt_deg', 'mountingAngle_deg', 'attachLabels', 'connects'],
  Vangs: ['name', 'structureAttach', 'tipLabel', 'rotation_deg', 'length_ft', 'relativeTo', 'autoAzimuth'],
  'Insulators Clamp': ['name', 'structureAttach', 'propertySet', 'upliftLimit'],
  'Insulator Strain': ['name', 'structureAttach', 'tipLabel', 'propertySet', 'rotation_deg', 'upliftLimit'],
  'Post insulator': ['name', 'structureAttach', 'tipLabel', 'propertySet', 'rotation_deg', 'braceAttach', 'upliftLimit'],
  'Insulator Suspension': ['name', 'structureAttach', 'tipLabel', 'propertySet'],
  'Guy & anchor': ['name', 'structureAttach', 'propertySet', 'anchorType', 'anchorX_ft', 'anchorZ_ft', 'anchorY_ft', 'leadLength_ft', 'rotation_deg', 'tilt_deg', 'referenceAnchor', 'installedTensionPercent', 'designTension_kips', 'ultimateTension_kips'],
  Equipment: ['name', 'structureAttach', 'propertySet', 'rotation_deg', 'verticalOffset_ft', 'relativeTo', 'antennaOrientation_deg'],
};
function insulatorSheet(row: AttributeRow) {
  const explicit = row.values.librarySheet;
  if (explicit && SHEETS.includes(String(explicit))) return explicit;
  const kind = String(row.values.type ?? '').toLowerCase();
  return kind.includes('dead') || kind.includes('strain') ? 'Insulator Strain' : kind.includes('suspension') ? 'Insulator Suspension' : kind.includes('clamp') ? 'Insulators Clamp' : 'Post insulator';
}
export function buildAttributionWorkbook(poles: PoleState[], spans: Span[], catalog: CatalogEntry[]): XLSX.WorkBook {
  const book = XLSX.utils.book_new(); const all = attributeRows(poles, spans);
  for (const sheet of SHEETS) {
    const source = REFERENCE[sheet] ?? []; const headers = source[0] ?? [];
    const tab = sheetTab[sheet];
    let table: Value[][] = [headers];
    if (!tab) {
      const entries = catalog.filter(e => e.sheet === sheet);
      table.push(...entries.map(e => headers.map(h => e.values[normalize(h)] ?? null)));
    } else {
      const rows = all.filter(r => r.tab === tab && (tab !== 'insulators' || insulatorSheet(r) === sheet) && (sheet !== 'Vangs' || r.values.relativeTo != null) && (sheet !== 'Attach labels' || r.values.relativeTo == null));
      table.push(...rows.map(r => headers.map((_, i) => {
        const key = fields[sheet]?.[i];
        if (key === 'ultimateTension_kips' && typeof r.values.guyRbs_lb === 'number') return r.values.guyRbs_lb / 1000;
        return key ? r.values[key] ?? null : null;
      })));
      const marker = source.findIndex(r => normalize(r[0]) === 'propertyset');
      const headerIndex = marker >= 0 ? marker + 1 : source.findIndex((r, i) => i > 0 && r.some(v => normalize(v) === 'stocknumber'));
      if (headerIndex > 0) {
        const propertyHeaders = source[headerIndex] ?? [];
        table.push([], ['Property Set'], propertyHeaders);
        table.push(...catalog.filter(e => e.sheet === sheet).map(e => propertyHeaders.map(h => e.values[normalize(h)] ?? null)));
      }
    }
    const ws = XLSX.utils.aoa_to_sheet(table);
    ws['!cols'] = headers.map(() => ({ wch: 20 }));
    XLSX.utils.book_append_sheet(book, ws, sheet);
  }
  // Hidden, versioned native payload preserves stable IDs, spans and properties absent from the reference schemas.
  const payload = JSON.stringify({ version: 1, poles, spans });
  const chunks = payload.match(/.{1,24000}/gs) ?? [];
  XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([['POLE X PRO attribution v1'], ...chunks.map(c => [c])]), '_POLEX_Design');
  book.Workbook = { Sheets: book.SheetNames.map(name => ({ name, Hidden: name === '_POLEX_Design' ? 2 : 0 })) };
  return book;
}
export function exportAttribution(poles: PoleState[], spans: Span[], catalog: CatalogEntry[]) {
  XLSX.writeFile(buildAttributionWorkbook(poles, spans, catalog), 'POLE_X_PRO_Attribution.xlsx', { compression: true });
}
export function readAttribution(data: ArrayBuffer): { poles: PoleState[]; spans: Span[] } {
  const book = XLSX.read(data, { type: 'array' });
  const ws = book.Sheets['_POLEX_Design'];
  if (!ws) throw new Error('This workbook has no POLE X PRO design data. Upload it as a component library; reference connectivity lacks pole ownership and complete span geometry.');
  const rows = XLSX.utils.sheet_to_json<string[]>(ws, { header: 1 });
  if (rows[0]?.[0] !== 'POLE X PRO attribution v1') throw new Error('Unsupported attribution workbook version.');
  const parsed = JSON.parse(rows.slice(1).map(r => r[0] ?? '').join(''));
  if (!Array.isArray(parsed.poles) || !parsed.poles.length || !Array.isArray(parsed.spans)) throw new Error('Missing poles or spans.');
  const ids = new Set<string>();
  for (const p of parsed.poles) {
    if (typeof p.id !== 'string' || ids.has(p.id) || typeof p.label !== 'string' || !['wood', 'steel', 'concrete', 'iron'].includes(p.type) || !Number.isFinite(p.height_ft) || p.height_ft <= 0 || !Number.isFinite(p.groundEmbed_ft) || p.groundEmbed_ft < 0 || p.groundEmbed_ft >= p.height_ft || !Number.isFinite(p.layoutX_ft) || !Array.isArray(p.attachments)) throw new Error('Invalid pole data or duplicate pole identifiers.');
    ids.add(p.id);
    const attachments = new Set<string>();
    for (const a of p.attachments) { if (typeof a.id !== 'string' || attachments.has(a.id) || typeof a.name !== 'string' || !Number.isFinite(a.heightFromTop) || !Number.isFinite(a.rotation_deg) || !Number.isFinite(a.tilt_deg) || !Number.isFinite(a.mountingAngle_deg) || !a.props || typeof a.props !== 'object') throw new Error('Invalid attachment data.'); attachments.add(a.id); }
  }
  const spans = new Set<string>();
  for (const s of parsed.spans) { if (typeof s.id !== 'string' || spans.has(s.id) || !ids.has(s.fromPoleId) || !ids.has(s.toPoleId) || typeof s.fromRef !== 'string' || typeof s.toRef !== 'string' || !Number.isFinite(s.sag_ft) || s.sag_ft < 0 || !Number.isFinite(s.tension_lb) || s.tension_lb < 0) throw new Error('Invalid span data or missing pole references.'); spans.add(s.id); }
  return { poles: parsed.poles.map((p: PoleState) => applyPolePropertyPatch(p, {})), spans: parsed.spans };
}