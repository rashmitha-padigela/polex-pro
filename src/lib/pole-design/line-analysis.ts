import type { PoleState, Span } from '@/components/pole-designer/types';
import { analyzeStructure, type ComponentUsage, type CableRow } from './analysis-report';
import type { StructuralOptions } from './structural';
import { getConductorSpec } from '@/lib/conductors';

export interface LineComponent extends ComponentUsage { poleId: string; poleLabel: string }
export interface LineSpan extends CableRow { poleId: string; from: string; to: string; rating_lb: number | null }
export function analyzeLine(poles: PoleState[], spans: Span[], opts: StructuralOptions) {
  const contextPoles = opts.poles?.length ? opts.poles : poles;
  const targetIds = new Set(poles.map(p => p.id));
  const structures = poles.map(pole => ({ pole, report: analyzeStructure(pole, spans, { ...opts, poles: contextPoles }) }));
  const components: LineComponent[] = structures.flatMap(({ pole, report }) => report.components.map(c => ({ ...c, poleId: pole.id, poleLabel: pole.label })));
  const byId = new Map(contextPoles.map(p => [p.id, p]));
  const scopedSpans = opts.poles?.length
    ? spans.filter(s => targetIds.has(s.fromPoleId) || targetIds.has(s.toPoleId))
    : spans;
  const wireRows: LineSpan[] = scopedSpans.map(s => {
    const candidates = structures.flatMap(({ pole, report }) => report.cables.filter(c => c.spanId === s.id).map(c => ({ ...c, poleId: pole.id })));
    candidates.sort((a, b) => Number(b.usage_pct === null) - Number(a.usage_pct === null) || (b.usage_pct ?? 0) - (a.usage_pct ?? 0));
    const c = candidates[0];
    const missingEndpoint = !byId.has(s.fromPoleId) || !byId.has(s.toPoleId);
    return { ...(c ?? { spanId: s.id, loadCase: '—', label: s.label || s.id, height_ft: 0, cable: s.size, diameter_in: null, span_ft: s.span_ft, tension_lb: s.tension_lb, vertical_lb: null, transverse_lb: null, longitudinal_lb: null, resultant_lb: null, usage_pct: null, status: 'fail' as const, poleId: s.fromPoleId }),
      status: missingEndpoint ? 'fail' as const : c?.status ?? 'fail' as const,
      note: missingEndpoint ? 'Input validation failed: missing endpoint pole.' : c?.note,
      from: byId.get(s.fromPoleId)?.label ?? s.fromPoleId, to: byId.get(s.toPoleId)?.label ?? s.toPoleId,
      rating_lb: getConductorSpec(s.size)?.ratedStrength_lb ?? null };
  });
  const governing = (group: ComponentUsage['group']) => components.filter(c => c.group === group).sort((a, b) => Number(b.status === 'fail') - Number(a.status === 'fail') || Number(b.usage_pct === null) - Number(a.usage_pct === null) || (b.usage_pct ?? 0) - (a.usage_pct ?? 0))[0];
  const issues = structures.flatMap(({ pole, report }) => [
    ...report.design.missing.map(reason => `${pole.label}: ${reason}`),
    ...report.components.filter(c => c.status !== 'pass').map(c => `${pole.label} / ${c.label}: ${c.usage_pct === null ? c.note : `Demand exceeds capacity (${c.usage_pct.toFixed(2)}%)`}`),
    ...report.design.checks.filter(c => c.status !== 'pass').map(c => `${pole.label}: ${c.message}`),
  ]).concat(wireRows.filter(c => c.status === 'fail').map(c => `${c.label}: ${c.note ?? 'Wire demand exceeds rated strength'}`));
  const status = !poles.length || structures.some(s => s.report.overall !== 'pass') || wireRows.some(s => s.status !== 'pass') ? 'fail' as const : 'pass' as const;
  return { status, structures, components, spans: wireRows, guys: components.filter(c => c.group === 'Guy'), crossarms: components.filter(c => c.group === 'Crossarm'), governingPole: governing('Pole'), governingGuy: governing('Guy'), governingCrossarm: governing('Crossarm'), governingSpan: [...wireRows].sort((a, b) => Number(b.status === 'fail') - Number(a.status === 'fail') || (b.usage_pct ?? 0) - (a.usage_pct ?? 0))[0], issues: [...new Set(issues)] };
}
export type LineAnalysis = ReturnType<typeof analyzeLine>;
export const lineTables = (r: LineAnalysis) => [
  { title: 'Span & Wire Loading', head: ['Span', 'From / To', 'Wire', 'Length ft', 'Load case', 'Wind lb', 'Vertical lb', 'H tension lb', 'Resultant lb', 'RBS lb', 'Usage %', 'Result'], rows: r.spans.map(c => [c.label, `${c.from} / ${c.to}`, c.cable, c.span_ft, c.loadCase, c.transverse_lb, c.vertical_lb, c.tension_lb, c.resultant_lb, c.rating_lb, c.usage_pct, c.status.toUpperCase()]), selection: r.spans.map(c => ({ poleId: c.poleId, spanId: c.spanId })) },
  { title: 'Guy Forces', head: ['Guy', 'Pole', 'Dimensions', 'AGL ft', 'Lead ft', 'Slope deg', 'Load case', 'Pull lb', 'Tension lb', 'RBS lb', 'SF', 'Usage %', 'Result'], rows: r.guys.map(c => [c.label, c.poleLabel, c.dimensions ?? '—', c.heightAgl_ft, c.lead_ft, c.slope_deg, c.loadCase, c.horizontal_lb, c.demand_lb, c.capacity_lb, c.safetyFactor, c.usage_pct, c.status.toUpperCase()]), selection: r.guys.map(c => ({ poleId: c.poleId, attachmentId: c.id })) },
  { title: 'Crossarm Usages', head: ['Arm', 'Pole', 'AGL ft', 'Dimensions', 'Wires', 'Load case', 'Vert M lb-ft', 'Trans M lb-ft', 'Stress psi', 'Allowed psi', 'Usage %', 'Result'], rows: r.crossarms.map(c => [c.label, c.poleLabel, c.heightAgl_ft, c.dimensions ?? '—', c.circuits ?? null, c.loadCase, c.verticalMoment_lbft, c.transverseMoment_lbft, c.stress_psi, c.allowable_psi, c.usage_pct, c.status.toUpperCase()]), selection: r.crossarms.map(c => ({ poleId: c.poleId, attachmentId: c.id })) },
];
export function lineCsv(r: LineAnalysis): string {
  const escape = (v: unknown) => { let s = v == null ? '' : String(v); if (/^[=+@\-\t\r]/.test(s)) s = `'${s}`; return `"${s.replaceAll('"', '""')}"`; };
  return [['POLE X PRO Line Analysis', r.status.toUpperCase()], ...lineTables(r).flatMap(t => [[t.title], t.head, ...t.rows]), ['Validation & scope'], ...r.issues.map(i => [i])].map(row => row.map(escape).join(',')).join('\r\n');
}