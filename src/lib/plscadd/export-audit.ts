import { aboveGroundHeight, type PoleState, type Span } from '@/components/pole-designer/types';
import { attributeRows, libraryPatch, updateAttributes, type Field, type AttributeRow } from './attributes';
import { panelFields, savePanelAttributes } from './panel-attributes';
import { BOUNDS, evaluateLookup } from './auto-resolve';
import { findEntry, BUILTIN, type CatalogEntry, type Category } from './library-catalog';
import type { LookupItem } from './manufacturer-lookup.functions';
import { analyzeLine } from '@/lib/pole-design/line-analysis';
import type { StructuralOptions } from '@/lib/pole-design/structural';
import { crossarmSection } from '@/lib/pole-design/crossarm-section';

export interface AuditCheck { id: string; rowId: string; feature: string; key: string; label: string; value: string; status: 'pass' | 'fail' | 'not-applicable'; reason: string; solution: string; editable: boolean }
export interface AuditReport { generatedAt: string; checks: AuditCheck[]; passed: number; failed: number; notApplicable: number; status: 'pass' | 'fail' }
export interface Correction { rowId: string; key: string; value: string; source: string; urls: string[] }
export interface CorrectionEvent { at: string; mode: 'automatic' | 'manual' | 'restore'; changes: { rowId: string; key: string; before: string; after: string; source: string; urls: string[] }[]; beforeFailed: number; afterFailed: number; note: string }
export interface AuditSession { original: { poles: PoleState[]; spans: Span[] }; before: AuditReport; history: CorrectionEvent[] }
const required: Record<string, string[]> = {
  poles: ['label', 'type', 'height_ft', 'groundEmbed_ft', 'topCircumference_in', 'circumference6ftFromButt_in', 'density_lb_ft3'],
  crossarms: ['size_ft', 'depth_in', 'thickness_in', 'sectionX_in3', 'sectionZ_in3', 'normalStress_psi', 'weight_lb'],
  insulators: ['length_ft', 'weight_lb', 'windArea_ft2', 'capacity_lb'],
  guys: ['guyRbs_lb', 'guyDiameter_in', 'guyWeight_lb_per_ft'],
  equipment: ['weight_lb', 'windArea_ft2', 'iceArea_ft2', 'dragCoefficient', 'shape', 'height_ft'],
  spans: ['size', 'tension_lb', 'sag_ft', 'fromPoleId', 'toPoleId', 'fromRef', 'toRef'], joints: [],
};
const positive = new Set(['height_ft', 'size_ft', 'depth_in', 'thickness_in', 'length_ft', 'diameter_ft', 'capacity_lb', 'guyRbs_lb', 'guyDiameter_in', 'sectionX_in3', 'sectionZ_in3', 'modulus_ksi', 'mor_ksi', 'normalStress_psi', 'topCircumference_in', 'circumference6ftFromButt_in', 'density_lb_ft3']);
const nonnegative = new Set(['groundEmbed_ft', 'weight_lb', 'windArea_ft2', 'iceArea_ft2', 'sag_ft', 'tension_lb', 'topCut_ft', 'bottomCut_ft', 'heightFromTop', 'guyWeight_lb_per_ft', 'clearanceMargin_ft']);
const blank = (v: unknown) => v == null || String(v).trim() === '';
export const auditValue = (v: unknown) => v == null ? '' : String(v);
/** An imported zero is an unused alternative, never a zero-capacity rating. */
function unusedUltimateRating(row: AttributeRow, key: string, value: unknown): boolean {
  if (row.tab !== 'poles' || key !== 'ultimateLoad_kips' || blank(value) || Number(value) !== 0) return false;
  let mode = String(row.values['strengthCheckType'] ?? '').trim().toLowerCase();
  try {
    const library: unknown = JSON.parse(String(row.values['libraryValues'] ?? '{}'));
    if (library && typeof library === 'object' && 'strengthchecktype' in library) mode = String(library.strengthchecktype).trim().toLowerCase();
  } catch { /* Malformed provenance cannot supply a strength mode. */ }
  if (mode && mode !== 'calculated') return false;
  return ['mor_ksi', 'topCircumference_in', 'circumference6ftFromButt_in'].every(k => {
    const n = Number(row.values[k]); return Number.isFinite(n) && n > 0;
  });
}
function derivedSection(row: AttributeRow, key: string, value: unknown): boolean {
  if (row.tab !== 'crossarms' || !blank(value)) return false;
  const section = crossarmSection(row.values);
  return key === 'sectionX_in3' ? section.xDerived : key === 'sectionZ_in3' ? section.zDerived : false;
}
export function fieldsForRow(row: AttributeRow): Field[] {
  const base = panelFields(row.tab).filter(f => f.key !== 'species' || row.values.type === 'wood');
  const hidden = new Set(['id', 'kind', 'libraryValues', 'librarySource', 'librarySheet', 'materialLibraryValues', 'materialLibrarySource']);
  return [...base, ...Object.keys(row.values).filter(k => !base.some(f => f.key === k) && !hidden.has(k) && !k.startsWith('_')).map(key => ({ key, label: key.replaceAll('_', ' '), kind: typeof row.values[key] === 'number' ? 'number' as const : undefined }))];
}
export function fieldFailure(row: AttributeRow, key: string, value: unknown): string | null {
  const field = fieldsForRow(row).find(f => f.key === key);
  if (unusedUltimateRating(row, key, value) || derivedSection(row, key, value)) return null;
  if (blank(value)) return required[row.tab]?.includes(key) ? 'Required engineering input is missing.' : null;
  if (field?.kind === 'number') {
    const n = Number(value);
    if (!Number.isFinite(n)) return 'Value must be a finite number.';
    if (positive.has(key) && n <= 0) return 'Value must be greater than zero.';
    if (nonnegative.has(key) && n < 0) return 'Value cannot be negative.';
    const bounds = key === 'height_ft' && row.tab !== 'poles' ? undefined : BOUNDS[key];
    if (bounds && (n < bounds[0] || n > bounds[1])) return `Outside supported plausibility bounds: ${bounds[0]}–${bounds[1]}. Verify the source; values are never clamped.`;
    if (key === 'gpsLat' && Math.abs(n) > 90) return 'Latitude must be between −90 and 90 degrees.';
    if (key === 'gpsLng' && Math.abs(n) > 180) return 'Longitude must be between −180 and 180 degrees.';
  }
  if (field?.options && !field.options.includes(String(value))) return `Unsupported option. Allowed: ${field.options.join(', ')}.`;
  return null;
}
export function auditDesign(poles: PoleState[], spans: Span[], opts: StructuralOptions): AuditReport {
  const contextPoles = opts.poles?.length ? opts.poles : poles;
  const targetIds = new Set(poles.map(p => p.id));
  const scopedSpans = opts.poles?.length
    ? spans.filter(s => targetIds.has(s.fromPoleId) || targetIds.has(s.toPoleId))
    : spans;
  const rows = attributeRows(poles, scopedSpans), checks: AuditCheck[] = [];
  for (const row of rows) {
    const feature = String(row.values.label || row.values.name || row.id);
    for (const field of fieldsForRow(row)) {
      const value = row.values[field.key], failure = fieldFailure(row, field.key, value);
      const optional = blank(value) && !required[row.tab]?.includes(field.key);
      const unused = unusedUltimateRating(row, field.key, value), derived = derivedSection(row, field.key, value);
      checks.push({ id: `${row.id}:field:${field.key}`, rowId: row.id, feature, key: field.key, label: field.label, value: auditValue(value), status: failure ? 'fail' : optional || unused || derived ? 'not-applicable' : 'pass', reason: failure ?? (unused ? 'Zero is an unused alternative rating; pole strength uses MOR and section geometry. Structural validation remains required.' : derived ? 'Not entered; section modulus is calculated from the entered solid rectangular wood dimensions in the shared structural analysis. Material strength remains required.' : optional ? 'Optional field not supplied; not verified.' : 'Schema, units and plausibility checks passed; source accuracy is not certified.'), solution: failure ? 'Supply the exact part’s value from a client library or official datasheet; confirm units before saving.' : '', editable: !field.readonly });
    }
    const add = (key: string, label: string, ok: boolean, reason: string, solution: string) => checks.push({ id: `${row.id}:relation:${key}`, rowId: row.id, feature, key, label, value: auditValue(row.values[key]), status: ok ? 'pass' : 'fail', reason, solution: ok ? '' : solution, editable: false });
    if (row.tab === 'poles') {
      const pole = poles.find(p => p.id === row.id);
      if (pole) {
        add('geometry', 'Cut / embedment geometry', aboveGroundHeight({ height_ft: pole.height_ft - Number(pole.attributes?.topCut_ft ?? 0) - Number(pole.attributes?.bottomCut_ft ?? 0), groundEmbed_ft: pole.groundEmbed_ft }) >= 5, 'Cuts and embedment must leave at least 5 ft above ground.', 'Verify surveyed total length, cuts and embedment; do not change measured geometry merely to pass.');
        add('capacity', 'Pole strength inputs', Number(pole.attributes?.mor_ksi) > 0 || Number(pole.attributes?.ultimateLoad_kips) > 0, 'A positive MOR or ultimate load rating is required.', 'Obtain the exact pole material strength or manufacturer load rating.');
      }
    }
    if (row.tab === 'spans') {
      for (const end of ['from', 'to'] as const) {
        const p = contextPoles.find(p => p.id === row.values[`${end}PoleId`]);
        const ref = String(row.values[`${end}Ref`] ?? '').split(':');
        const id = ref.length > 1 ? ref[1] : ref[0];
        add(`${end}Ref`, `${end} endpoint connectivity`, !!p?.attachments.some(a => a.id === id), 'Endpoint must reference an existing pole attachment.', 'Reconnect the conductor to a real attachment in the designer.');
      }
    }
  }
  const line = analyzeLine(poles, scopedSpans, opts);
  for (const { pole, report } of line.structures) {
    for (const c of report.design.checks) checks.push({ id: `${pole.id}:structural:${c.id}`, rowId: pole.id, feature: pole.label, key: c.id, label: c.title, value: auditValue(c.value), status: c.status === 'pass' ? 'pass' : 'fail', reason: `${c.rule}: ${c.message}`, solution: c.status === 'pass' ? '' : 'Resolve the stated inputs or have an engineer revise sizing, framing or loading. Do not inflate ratings or reduce loads to obtain a pass.', editable: false });
    for (const c of report.components) checks.push({ id: `${pole.id}:component:${c.id}`, rowId: c.group === 'Pole' ? pole.id : `${pole.id}/${c.id}`, feature: `${pole.label} / ${c.label}`, key: 'usage', label: `${c.group} usage`, value: c.usage_pct == null ? '' : `${c.usage_pct.toFixed(2)}%`, status: c.status === 'pass' ? 'pass' : 'fail', reason: c.note || (c.usage_pct == null ? 'Missing rated capacity or load geometry.' : `Demand ${c.demand_lb} vs capacity ${c.capacity_lb}; governing case ${c.loadCase}.`), solution: c.status === 'pass' ? '' : 'Supply missing certified ratings or revise the physical design with engineering approval.', editable: false });
  }
  line.spans.forEach(c => checks.push({ id: `${c.spanId}:wire:usage`, rowId: c.spanId, feature: c.label, key: 'usage', label: 'Wire usage', value: auditValue(c.usage_pct), status: c.status, reason: c.note || `Governing ${c.loadCase}; resultant ${c.resultant_lb} lb / rated ${c.rating_lb} lb.`, solution: c.status === 'pass' ? '' : 'Verify conductor specification, connectivity and actual tension; redesign overloaded spans.', editable: false }));
  if (!poles.length) checks.push({ id: 'empty', rowId: '', feature: 'Design', key: '', label: 'Design contents', value: '', status: 'fail', reason: 'No poles are available.', solution: 'Create or import a design before export.', editable: false });
  const failed = checks.filter(c => c.status === 'fail').length;
  return { generatedAt: new Date().toISOString(), checks, passed: checks.filter(c => c.status === 'pass').length, failed, notApplicable: checks.filter(c => c.status === 'not-applicable').length, status: failed ? 'fail' : 'pass' };
}
export function exactLibraryCorrections(row: AttributeRow, catalog: CatalogEntry[]): Correction[] {
  if (row.tab === 'spans' || row.tab === 'joints') return [];
  const query = String(row.values.stockNumber || row.values.propertySet || '').trim();
  if (!query) return [];
  // Client candidates always outrank references; ambiguous exact identities are never selected.
  const client = catalog.filter(e => !BUILTIN.some(b => b.source === e.source && b.sheet === e.sheet && b.label === e.label));
  const identity = (s: string) => s.trim().toLowerCase().replace(/\s+/g, ' ');
  const candidates = client.filter(e => e.category === row.tab && [e.label, e.stock].some(s => s && identity(s) === identity(query)));
  const entry = candidates.length ? (candidates.length === 1 ? candidates[0] : undefined) : findEntry(catalog, row.tab as Category, query);
  if (!entry) return [];
  return Object.entries(libraryPatch(entry)).filter(([key, value]) => blank(row.values[key]) && fieldsForRow(row).some(f => f.key === key && !f.readonly) && !fieldFailure(row, key, value) && !['propertySet', 'stockNumber', 'height_ft', 'groundEmbed_ft'].includes(key)).map(([key, value]) => ({ rowId: row.id, key, value: String(value), source: candidates.length ? `Client library / ${entry.label}` : `Standard reference / ${entry.label}`, urls: [] }));
}
const officialDomains = ['hubbell.com', 'macleanpower.com', 'hughesbros.com', 'southwire.com', 'eaton.com', 'brooksmanufacturing.com'];
export function safeWebCorrections(row: AttributeRow, items: LookupItem[]): Correction[] {
  const allowed = fieldsForRow(row).filter(f => !f.readonly && blank(row.values[f.key]));
  const numeric = new Set(allowed.filter(f => f.kind === 'number').map(f => f.key));
  const official = items.filter(i => {
    try {
      const u = new URL(i.sourceUrl), unit = i.unit.toLowerCase().replaceAll(' ', '').replaceAll('³', '3').replaceAll('⁴', '4');
      // The existing unit converter does not handle density, inertia or dimensionless suffixes.
      // For these fields only exact canonical units are safe; never treat an unknown unit as canonical.
      const exactUnits: Record<string, string[]> = { density_lb_ft3: ['lb/ft3', 'lbs/ft3'], ix_in4: ['in4'], iz_in4: ['in4'], sectionX_in3: ['in3'], sectionZ_in3: ['in3'], dragCoefficient: ['1', 'unitless', 'dimensionless'] };
      const supportedSuffix = ['_lb', '_kips', '_ksi', '_psi', '_ft', '_in', '_ft2', '_in2'].some(s => i.key.endsWith(s));
      const validUnit = exactUnits[i.key] ? exactUnits[i.key].includes(unit) : supportedSuffix;
      return u.protocol === 'https:' && officialDomains.some(d => u.hostname === d || u.hostname.endsWith(`.${d}`)) && i.confidence >= 0.98 && !!unit && validUnit;
    } catch { return false; }
  });
  return evaluateLookup(official, row.values, numeric).filter(p => p.verdict === 'accepted' && allowed.some(f => f.key === p.key) && new Set(p.sources.map(s => s.url)).size >= 2 && !fieldFailure(row, p.key, p.value) && !['height_ft', 'groundEmbed_ft', 'propertySet', 'stockNumber', 'rotation_deg', 'heightFromTop'].includes(p.key)).map(p => ({ rowId: row.id, key: p.key, value: p.value, source: 'Corroborated official manufacturer sources (AI extraction)', urls: p.sources.map(s => s.url) }));
}
export function applyCorrections(poles: PoleState[], spans: Span[], corrections: Correction[], opts: StructuralOptions, automatic: boolean) {
  const before = auditDesign(poles, spans, opts), rows = attributeRows(poles, spans);
  let next = { poles, spans };
  const changes: CorrectionEvent['changes'] = [];
  for (const correction of corrections) {
    const row = rows.find(r => r.id === correction.rowId);
    if (!row) throw new Error('Feature no longer exists. Run validation again.');
    const field = fieldsForRow(row).find(f => f.key === correction.key);
    if (!field || field.readonly) throw new Error('This field is not directly editable.');
    if (automatic && !blank(row.values[correction.key])) throw new Error('Automatic correction never overwrites existing values.');
    const failure = fieldFailure(row, correction.key, correction.value);
    if (failure) throw new Error(failure);
    if (row.tab === 'spans') {
      const patch = { [correction.key]: field.kind === 'number' ? Number(correction.value) : correction.value };
      // Span mutation is shared with the attribute table, including manual tension flags.
      next = updateSpanCorrection(next, row, patch);
    } else if (row.poleId) next = savePanelAttributes(next.poles, next.spans, row.poleId, row.attachmentId, { [correction.key]: correction.value }, []);
    changes.push({ rowId: row.id, key: correction.key, before: auditValue(row.values[correction.key]), after: correction.value, source: correction.source, urls: correction.urls });
  }
  const after = auditDesign(next.poles, next.spans, opts);
  for (const row of attributeRows(next.poles, next.spans)) {
    const original = rows.find(r => r.id === row.id);
    if (!original) continue;
    for (const [key, value] of Object.entries(row.values)) {
      if (auditValue(original.values[key]) !== auditValue(value) && !changes.some(c => c.rowId === row.id && c.key === key)) changes.push({ rowId: row.id, key, before: auditValue(original.values[key]), after: auditValue(value), source: 'Shared engineering mutation (dependent value)', urls: [] });
    }
  }
  if (automatic) {
    const oldFailures = new Set(before.checks.filter(c => c.status === 'fail').map(c => c.id));
    if (after.checks.some(c => c.status === 'fail' && !oldFailures.has(c.id))) throw new Error('Correction introduces a new failed check. No changes were applied.');
  }
  return { ...next, after, event: { at: new Date().toISOString(), mode: automatic ? 'automatic' as const : 'manual' as const, changes, beforeFailed: before.failed, afterFailed: after.failed, note: '' } };
}
function updateSpanCorrection(next: { poles: PoleState[]; spans: Span[] }, row: AttributeRow, patch: Record<string, string | number>) { return updateAttributes(next.poles, next.spans, [row], patch, []); }
export function newAuditSession(poles: PoleState[], spans: Span[], opts: StructuralOptions): AuditSession { return { original: structuredClone({ poles, spans }), before: auditDesign(poles, spans, opts), history: [] }; }