import { findEntry, normalize, BUILTIN, type CatalogEntry, type Category } from './library-catalog';
import type { LookupItem } from './manufacturer-lookup.functions';

/** Physical plausibility bounds in POLE X PRO units; values outside are rejected, never clamped. */
export const BOUNDS: Record<string, [number, number]> = {
  height_ft: [10, 200], groundEmbed_ft: [2, 40], weight_lb: [0.1, 50000], windArea_ft2: [0, 500], iceArea_ft2: [0, 500],
  modulus_ksi: [500, 35000], mor_ksi: [1, 120], density_lb_ft3: [10, 600], ultimateLoad_kips: [0.1, 500], dragCoefficient: [0.3, 3],
  area_in2: [0.01, 500], ix_in4: [0.01, 20000], iz_in4: [0.01, 20000], sectionX_in3: [0.01, 5000], sectionZ_in3: [0.01, 5000],
  normalStress_psi: [100, 120000], capacity_lb: [10, 500000], length_ft: [0.1, 60], length_in: [1, 400], diameter_in: [0.05, 200],
  tipCircumference_in: [10, 80], buttCircumference_in: [15, 200], topCircumference_in: [10, 80], circumference6ftFromButt_in: [15, 200], topCut_ft: [0, 60], bottomCut_ft: [0, 60], kva: [1, 5000], rbs_lb: [100, 200000],
};
const UNIT: Record<string, Record<string, number>> = { // to target unit by key suffix
  _lb: { lb: 1, lbs: 1, lbf: 1, kip: 1000, kips: 1000, kg: 2.20462, kn: 224.809, n: 0.224809 },
  _kips: { kip: 1, kips: 1, lb: 0.001, lbs: 0.001, lbf: 0.001, kn: 0.224809 },
  _ksi: { ksi: 1, psi: 0.001, mpa: 0.145038, gpa: 145.038 },
  _psi: { psi: 1, ksi: 1000, mpa: 145.038 },
  _ft: { ft: 1, feet: 1, in: 1 / 12, m: 3.28084, mm: 0.00328084 },
  _in: { in: 1, inch: 1, inches: 1, mm: 0.0393701, cm: 0.393701, ft: 12 },
  _ft2: { ft2: 1, sqft: 1, in2: 1 / 144, m2: 10.7639 },
  _in2: { in2: 1, sqin: 1, mm2: 0.00155, cm2: 0.155 },
};
export function convert(key: string, value: number, unit: string): number | null {
  const u = unit.toLowerCase().replace(/[\s.²^]/g, m => (m === '²' || m === '^' ? '2' : '')).replace('sq', 'sq');
  const suffix = Object.keys(UNIT).sort((a, b) => b.length - a.length).find(s => key.endsWith(s));
  if (!suffix || !u) return value; // unitless or unit-agnostic field
  const f = UNIT[suffix][u]; return f == null ? null : value * f;
}
export type Verdict = 'accepted' | 'verify' | 'rejected' | 'conflict';
export interface Proposal { key: string; value: string; verdict: Verdict; reason: string; sources: { url: string; title: string; confidence: number }[] }

/** Accept only cited, consistent, in-range, high-confidence values; everything else needs user verification. */
export function evaluateLookup(items: LookupItem[], current: Record<string, unknown>, numericKeys: Set<string>): Proposal[] {
  const by = new Map<string, LookupItem[]>(); items.forEach(i => by.set(i.key, [...(by.get(i.key) ?? []), i]));
  const out: Proposal[] = [];
  for (const [key, list] of by) {
    const sources = list.map(i => ({ url: i.sourceUrl, title: i.sourceTitle, confidence: i.confidence }));
    const cited = list.filter(i => /^https?:\/\//.test(i.sourceUrl));
    if (!cited.length) { out.push({ key, value: String(list[0].value), verdict: 'rejected', reason: 'No source link', sources }); continue; }
    let value: string; const numeric = numericKeys.has(key);
    if (numeric) {
      const vals = cited.map(i => convert(key, Number(i.value), i.unit));
      if (vals.some(v => v == null || !Number.isFinite(v))) { out.push({ key, value: String(cited[0].value), verdict: 'rejected', reason: `Unrecognized unit "${cited[0].unit}"`, sources }); continue; }
      const nums = vals as number[]; const lo = Math.min(...nums), hi = Math.max(...nums);
      if (hi - lo > Math.max(1e-9, 0.02 * Math.abs(hi))) { out.push({ key, value: nums.map(n => +n.toPrecision(6)).join(' / '), verdict: 'conflict', reason: 'Sources disagree', sources }); continue; }
      const b = BOUNDS[key]; const v = nums[0];
      if (b && (v < b[0] || v > b[1])) { out.push({ key, value: String(+v.toPrecision(6)), verdict: 'rejected', reason: `Outside plausible range ${b[0]}–${b[1]}`, sources }); continue; }
      value = String(+v.toPrecision(6));
      const cur = Number(current[key]);
      if (current[key] != null && current[key] !== '' && Number.isFinite(cur) && Math.abs(cur - v) > 0.02 * Math.max(Math.abs(cur), Math.abs(v))) {
        out.push({ key, value, verdict: 'conflict', reason: `Differs from current value ${cur}`, sources }); continue;
      }
    } else value = String(cited[0].value).trim();
    const conf = Math.max(...cited.map(i => i.confidence));
    out.push({ key, value, verdict: conf >= 0.85 ? 'accepted' : 'verify', reason: conf >= 0.85 ? 'Cited source' : `Low match confidence (${Math.round(conf * 100)}%)`, sources });
  }
  return out;
}

/** Tiered library match: client upload > built-in reference; exact label/stock, then a unique normalized containment match. */
export function bestLibraryMatch(catalog: CatalogEntry[], category: Category, query: string): { entry?: CatalogEntry; tier?: 'client' | 'standard'; candidates: CatalogEntry[] } {
  if (!query.trim()) return { candidates: [] };
  const builtin = new Set(BUILTIN.map(e => `${e.sheet}:${e.label}`));
  const tierOf = (e: CatalogEntry) => (builtin.has(`${e.sheet}:${e.label}`) && e.source === BUILTIN[0]?.source ? 'standard' : 'client') as 'client' | 'standard';
  const exact = findEntry(catalog, category, query);
  if (exact) return { entry: exact, tier: tierOf(exact), candidates: [exact] };
  const q = normalize(query);
  const hits = catalog.filter(e => e.category === category && [e.label, e.stock].some(v => v && q.length >= 3 && normalize(v).includes(q)));
  const client = hits.filter(e => tierOf(e) === 'client');
  const pool = client.length ? client : hits;
  return pool.length === 1 ? { entry: pool[0], tier: tierOf(pool[0]), candidates: pool } : { candidates: hits.slice(0, 8) };
}
