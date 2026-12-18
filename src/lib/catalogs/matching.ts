// Universal engineering catalog matching. Pure: no storage, no UI.
// Items match only on technical invariants; names and labels never establish equivalence.

export const CATEGORIES = ['pole', 'conductor', 'insulator', 'crossarm', 'hardware', 'attachment', 'structure'] as const;
export type CatalogCategory = typeof CATEGORIES[number];
export const CATEGORY_LABELS: Record<CatalogCategory, string> = {
  pole: 'Poles', conductor: 'Conductors', insulator: 'Insulators', crossarm: 'Crossarms',
  hardware: 'Hardware', attachment: 'Attachments & guys', structure: 'Structures',
};
export type SpecValue = string | number;
export interface UniversalItem {
  id: string;
  category: CatalogCategory;
  label: string;
  manufacturer?: string;
  model?: string;
  /** Canonical specs in feet, inches, pounds, psi, kV. */
  specs: Record<string, SpecValue>;
  /** Every original field, untouched. */
  raw: Record<string, unknown>;
  source: string;
}
export type Verdict = 'exact' | 'compatible' | 'review' | 'conflict' | 'incompatible';
export interface Check { key: string; kind: 'identity' | 'dimension' | 'strength'; source?: SpecValue; target?: SpecValue; ok: boolean | null; note: string }
export interface MatchResult { sourceId: string; targetId: string; verdict: Verdict; score: number; checks: Check[] }

interface Rule { identity: string[]; dimensions: [string, number][]; strength: string[] }
/** Dimension tolerance is relative; strengths must be >= the source requirement. */
export const RULES: Record<CatalogCategory, Rule> = {
  pole: { identity: ['material', 'species', 'class'], dimensions: [['height_ft', 0.005], ['tip_circ_in', 0.01], ['groundline_circ_in', 0.01], ['top_diameter_in', 0.01], ['butt_diameter_in', 0.01]], strength: ['mor_psi', 'ultimate_load_lb'] },
  conductor: { identity: ['material', 'stranding'], dimensions: [['diameter_in', 0.005], ['weight_lb_ft', 0.01], ['area_kcmil', 0.01]], strength: ['rts_lb'] },
  insulator: { identity: ['type', 'material'], dimensions: [['voltage_kv', 0], ['length_in', 0.02]], strength: ['cantilever_lb', 'tension_lb', 'compression_lb'] },
  crossarm: { identity: ['material'], dimensions: [['length_ft', 0.005], ['width_in', 0.01], ['depth_in', 0.01]], strength: ['moment_ftlb', 'vertical_lb', 'transverse_lb'] },
  hardware: { identity: ['type', 'material'], dimensions: [['diameter_in', 0.005], ['length_in', 0.01]], strength: ['ultimate_lb', 'working_lb'] },
  attachment: { identity: ['type', 'grade'], dimensions: [['diameter_in', 0.005]], strength: ['rts_lb', 'holding_lb'] },
  structure: { identity: ['framing'], dimensions: [['phase_spacing_ft', 0.01], ['arm_length_ft', 0.01]], strength: [] },
};

export const norm = (v: unknown) => String(v ?? '').toLowerCase().replace(/[^a-z0-9.]/g, '');
const num = (v: SpecValue | undefined) => (typeof v === 'number' ? v : v != null && v !== '' && Number.isFinite(Number(v)) ? Number(v) : undefined);

export function compareItems(source: UniversalItem, target: UniversalItem): MatchResult {
  const checks: Check[] = [];
  const base = { sourceId: source.id, targetId: target.id };
  if (source.category !== target.category) return { ...base, verdict: 'incompatible', score: 0, checks: [{ key: 'category', kind: 'identity', source: source.category, target: target.category, ok: false, note: 'Different component category' }] };
  const rule = RULES[source.category];
  for (const key of rule.identity) {
    const a = source.specs[key], b = target.specs[key];
    if (a == null && b == null) continue;
    checks.push(a == null || b == null ? { key, kind: 'identity', source: a, target: b, ok: null, note: 'Missing on one side' } : { key, kind: 'identity', source: a, target: b, ok: norm(a) === norm(b), note: norm(a) === norm(b) ? 'Same' : 'Different' });
  }
  for (const [key, tol] of rule.dimensions) {
    const a = num(source.specs[key]), b = num(target.specs[key]);
    if (a == null && b == null) continue;
    if (a == null || b == null) { checks.push({ key, kind: 'dimension', source: a, target: b, ok: null, note: 'Missing on one side' }); continue; }
    const delta = a === 0 ? Math.abs(b) : Math.abs(b - a) / Math.abs(a);
    checks.push({ key, kind: 'dimension', source: a, target: b, ok: delta <= tol + 1e-9, note: delta <= tol + 1e-9 ? 'Within tolerance' : `${(delta * 100).toFixed(1)}% difference` });
  }
  for (const key of rule.strength) {
    const a = num(source.specs[key]), b = num(target.specs[key]);
    if (a == null && b == null) continue;
    if (a == null || b == null) { checks.push({ key, kind: 'strength', source: a, target: b, ok: null, note: 'Rating missing on one side' }); continue; }
    checks.push({ key, kind: 'strength', source: a, target: b, ok: b >= a - 1e-9, note: b >= a - 1e-9 ? 'Meets or exceeds' : 'Lower rating' });
  }
  const failed = checks.some(c => c.ok === false);
  const missing = checks.some(c => c.ok === null);
  const passed = checks.filter(c => c.ok === true).length;
  const sameId = !!(source.manufacturer && source.model && target.manufacturer && target.model && norm(source.manufacturer) === norm(target.manufacturer) && norm(source.model) === norm(target.model));
  const technical = checks.filter(c => c.kind !== 'identity').length;
  let verdict: Verdict;
  if (failed) verdict = sameId ? 'conflict' : 'incompatible';
  else if (passed === 0) verdict = 'review'; // nothing technical to compare: never equate by name
  else if (missing || technical === 0) verdict = 'review';
  else verdict = sameId ? 'exact' : 'compatible';
  const score = checks.length ? Math.round((passed / checks.length) * 100) : 0;
  return { ...base, verdict, score, checks };
}

const RANK: Record<Verdict, number> = { exact: 4, compatible: 3, review: 2, conflict: 1, incompatible: 0 };
export interface ItemMatch { item: UniversalItem; best?: MatchResult; candidates: MatchResult[]; status: Verdict | 'missing' }
export function matchCatalog(source: UniversalItem[], target: UniversalItem[]): ItemMatch[] {
  return source.map(item => {
    const candidates = target.filter(t => t.category === item.category).map(t => compareItems(item, t))
      .filter(r => r.verdict !== 'incompatible').sort((a, b) => RANK[b.verdict] - RANK[a.verdict] || b.score - a.score);
    const best = candidates[0];
    // Two different equally-good automatic matches are ambiguous -> review.
    if (best && (best.verdict === 'compatible') && candidates[1]?.verdict === 'compatible' && candidates[1].score === best.score) return { item, best: { ...best, verdict: 'review' }, candidates, status: 'review' };
    return { item, best, candidates, status: best ? best.verdict : 'missing' };
  });
}

/** Same category and every comparable spec agrees; names alone never make a duplicate. */
export function findDuplicates(items: UniversalItem[]): UniversalItem[][] {
  const groups: UniversalItem[][] = [];
  const used = new Set<string>();
  for (const a of items) {
    if (used.has(a.id)) continue;
    const group = [a];
    for (const b of items) {
      if (b.id === a.id || used.has(b.id)) continue;
      const r = compareItems(a, b), r2 = compareItems(b, a);
      const keysA = Object.keys(a.specs).sort().join(), keysB = Object.keys(b.specs).sort().join();
      if (keysA === keysB && r.checks.length && r.checks.every(c => c.ok === true) && r2.checks.every(c => c.ok === true)) group.push(b);
    }
    if (group.length > 1) { group.forEach(g => used.add(g.id)); groups.push(group); }
  }
  return groups;
}

/** A user may map manually only when no technical check fails. */
export function canMapManually(r: MatchResult) { return r.verdict !== 'incompatible' && r.verdict !== 'conflict'; }
