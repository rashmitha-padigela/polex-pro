/** Shared Guy & Anchor dimensions. Selection labels retain their original spelling. */
import { partsFor, partProps } from '@/lib/parts-library';
import type { Attachment, PoleState } from '@/components/pole-designer/types';

export const ANCHOR_TYPES = ['Expanding', 'Screw', 'Plate', 'Rock', 'Log', 'Cross-Plate'];
// Published CHANCE expanding/plate rods; retained existing long-rod choices are not rated by size alone.
export const ANCHOR_ROD_SOURCE = 'https://www.hubbell.com/hubbell/en/products/data-communications/anchoring/expandingplate-anchor-rod-extension/c/2862226';
export const ANCHOR_ROD_SIZES = [
  ...[5, 6, 7, 8].map(n => `5/8" x ${n}'`),
  ...[6, 7, 8, 9, 10].map(n => `3/4" x ${n}'`),
  `1" x 10'`,
];
const EXISTING_GUY_SIZES = ['1/4" EHS', '5/16" EHS', '3/8" EHS', '7/16" EHS', '1/2" EHS', '5/8" EHS'];
export const finite = (v: unknown): number | null => v === '' || v == null || !Number.isFinite(Number(v)) ? null : Number(v);
const positive = (v: unknown) => { const n = finite(v); return n !== null && n > 0 ? n : null; };
export function fraction(v: string): number | null {
  const m = v.trim().replace(/(\d)-(\d+\/\d+)/, '$1 $2').match(/^(?:(\d+)\s+)?(\d+)\/(\d+)$/);
  if (m) { const denominator = Number(m[3]); return denominator > 0 ? Number(m[1] ?? 0) + Number(m[2]) / denominator : null; }
  return positive(v);
}
export function diameterIn(label: unknown): number | null {
  const m = String(label ?? '').match(/^\s*((?:\d+[\s-]+)?\d+\/\d+|\d+(?:\.\d+)?)\s*(?:"|″|in\b)/i);
  return m ? fraction(m[1]) : null;
}
export function guySize(p: Attachment['props']) { return String(p.guyWireSize ?? p.wire ?? p.size ?? ''); }
export function guyDimensions(p: Attachment['props']) {
  const rod = String(p.anchorRodSize ?? '').match(/[x×]\s*(\d+(?:\.\d+)?)\s*(?:'|′|ft\b)/i);
  return {
    wireDiameter_in: diameterIn(guySize(p)) ?? positive(p.guyDiameter_in),
    rodDiameter_in: diameterIn(p.anchorRodSize) ?? positive(p.anchorRodDiameter_in),
    rodLength_ft: rod ? positive(rod[1]) : positive(p.anchorRodLength_ft),
  };
}
export function optionsWithSelected(options: string[], selected: unknown) {
  const value = String(selected ?? '');
  return [...new Set([...options, ...(value ? [value] : [])])];
}
export function guyWireSizes(selected?: unknown) {
  return optionsWithSelected([...EXISTING_GUY_SIZES, ...partsFor('guy').map(p => String(p.props.guyWireSize ?? p.name))], selected)
    .sort((a, b) => (diameterIn(a) ?? Infinity) - (diameterIn(b) ?? Infinity) || a.localeCompare(b));
}
const RATING_KEYS = ['ratedLoad_lb', 'capacity_lb', 'ultimateLoad_lb', 'transCapacity_lb', 'guyRbs_lb', 'rbs_lb', 'breakingStrength_lb', 'mechanicalRating_lb', 'ultimateLoad_kips'];
/** Only explicit edits synchronize catalog ratings; loading never rewrites saved engineering values. */
export function applyGuyPatch(current: Attachment['props'], patch: Attachment['props']): Attachment['props'] {
  for (const key of ['guyDiameter_in', 'anchorRodDiameter_in', 'anchorRodLength_ft']) {
    if (patch[key] !== undefined && positive(patch[key]) === null) throw new Error(`${key}: enter a positive finite dimension.`);
  }
  const next = { ...current, ...patch };
  if (patch.guyDiameter_in !== undefined && patch.guyWireSize === undefined && positive(patch.guyDiameter_in) !== guyDimensions(current).wireDiameter_in) {
    next.guyWireSize = `${patch.guyDiameter_in}"${/\bEHS\b/i.test(guySize(current)) ? ' EHS' : ''}`;
  }
  if ((next.guyWireSize !== current.guyWireSize || !RATING_KEYS.some(k => positive(current[k]) !== null)) && (patch.guyWireSize !== undefined || patch.guyDiameter_in !== undefined)) {
    for (const key of [...RATING_KEYS, 'guyWeight_lb_per_ft', 'partId', 'partSource', 'partSourceUrl', 'partVerification', 'propertySet', 'librarySource', 'libraryValues', 'librarySheet']) delete next[key];
    const candidates = partsFor('guy').filter(p => String(p.props.guyWireSize ?? p.name) === next.guyWireSize);
    const part = patch.partId ? candidates.find(p => p.id === patch.partId) : candidates.length === 1 ? candidates[0] : undefined;
    if (part) Object.assign(next, partProps(part));
    next.guyWireSize = String(next.guyWireSize);
    const dia = diameterIn(next.guyWireSize); if (dia !== null) next.guyDiameter_in = dia; else delete next.guyDiameter_in;
    if ('wire' in current) next.wire = next.guyWireSize;
    if ('size' in current) next.size = next.guyWireSize;
    for (const key of [...RATING_KEYS, 'guyWeight_lb_per_ft', 'partId', 'partSource', 'partSourceUrl', 'partVerification', 'propertySet', 'librarySource', 'libraryValues', 'librarySheet']) if (patch[key] !== undefined) next[key] = patch[key];
  }
  if ((patch.anchorRodDiameter_in !== undefined || patch.anchorRodLength_ft !== undefined) && patch.anchorRodSize === undefined) {
    const old = guyDimensions(current);
    const diameter = positive(patch.anchorRodDiameter_in) ?? old.rodDiameter_in;
    const length = positive(patch.anchorRodLength_ft) ?? old.rodLength_ft;
    if (diameter !== null && length !== null) next.anchorRodSize = `${diameter}" x ${length}'`;
  }
  if (patch.anchorRodSize !== undefined) {
    const d = guyDimensions({ anchorRodSize: patch.anchorRodSize });
    if (d.rodDiameter_in !== null) next.anchorRodDiameter_in = d.rodDiameter_in; else delete next.anchorRodDiameter_in;
    if (d.rodLength_ft !== null) next.anchorRodLength_ft = d.rodLength_ft; else delete next.anchorRodLength_ft;
  }
  return next;
}
export function guyDescription(p: Attachment['props']) {
  return [guySize(p) || 'Wire size unavailable', p.anchorRodSize ? `Rod ${p.anchorRodSize}` : 'Rod size unavailable', p.anchorType ? String(p.anchorType) : 'Anchor type unavailable'].join(' · ');
}
/** World-plan anchor geometry shared by engineering, models and drawings. */
export function guyGeometry(pole: PoleState, a: Attachment, h: number) {
  const x = finite(a.props.anchorX_ft), z = finite(a.props.anchorZ_ft);
  const dx = x === null ? null : x - pole.layoutX_ft, dz = z === null ? null : z - (pole.layoutZ_ft ?? 0);
  const lead = dx !== null && dz !== null ? Math.hypot(dx, dz) : positive(a.props.leadLength_ft ?? a.props.lead_ft);
  const dir = finite(a.props.direction_deg);
  const angle = (dir === null && a.props.leadLength_ft !== undefined) ? null : ((dir ?? 0) + a.rotation_deg + (pole.headingDeg ?? 0)) * Math.PI / 180;
  const ux = lead && dx !== null && dz !== null ? dx / lead : angle === null ? null : Math.cos(angle);
  const uz = lead && dx !== null && dz !== null ? dz / lead : angle === null ? null : Math.sin(angle);
  const anchorY = finite(a.props.anchorY_ft) ?? 0;
  const rise = h - anchorY;
  return { lead, ux, uz, rise, anchorY, slope: lead && rise > 0 ? Math.atan2(rise, lead) * 180 / Math.PI : null };
}