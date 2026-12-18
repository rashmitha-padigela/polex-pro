// Standard bare overhead conductors identified by their published code word
// (ASTM B231 AAC, B232 ACSR, A475 steel strand). Values are nominal published data.
import type { SpecValue, UniversalItem } from './matching';

interface Std { code: string; material: string; stranding: string; area_kcmil?: number; diameter_in: number; weight_lb_ft: number; rts_lb: number }
const STANDARD: Std[] = [
  { code: 'Swanate', material: 'ACSR', stranding: '7/1', area_kcmil: 41.74, diameter_in: 0.257, weight_lb_ft: 0.067, rts_lb: 2280 },
  { code: 'Sparate', material: 'ACSR', stranding: '7/1', area_kcmil: 66.36, diameter_in: 0.325, weight_lb_ft: 0.1067, rts_lb: 3510 },
  { code: 'Raven', material: 'ACSR', stranding: '6/1', area_kcmil: 105.6, diameter_in: 0.398, weight_lb_ft: 0.1452, rts_lb: 4380 },
  { code: 'Quail', material: 'ACSR', stranding: '6/1', area_kcmil: 133.1, diameter_in: 0.447, weight_lb_ft: 0.1831, rts_lb: 5300 },
  { code: 'Penguin', material: 'ACSR', stranding: '6/1', area_kcmil: 211.6, diameter_in: 0.563, weight_lb_ft: 0.291, rts_lb: 8350 },
  { code: 'Linnet', material: 'ACSR', stranding: '26/7', area_kcmil: 336.4, diameter_in: 0.72, weight_lb_ft: 0.463, rts_lb: 14100 },
  { code: 'Oriole', material: 'ACSR', stranding: '30/7', area_kcmil: 336.4, diameter_in: 0.741, weight_lb_ft: 0.527, rts_lb: 17300 },
  { code: 'Hawk', material: 'ACSR', stranding: '26/7', area_kcmil: 477, diameter_in: 0.858, weight_lb_ft: 0.656, rts_lb: 19500 },
  { code: 'Drake', material: 'ACSR', stranding: '26/7', area_kcmil: 795, diameter_in: 1.108, weight_lb_ft: 1.093, rts_lb: 31500 },
  { code: 'Tulip', material: 'AAC', stranding: '19', area_kcmil: 336.4, diameter_in: 0.666, weight_lb_ft: 0.316, rts_lb: 6150 },
  { code: 'Arbutus', material: 'AAC', stranding: '37', area_kcmil: 795, diameter_in: 1.026, weight_lb_ft: 0.746, rts_lb: 13900 },
  { code: '3/8 EHS', material: 'Steel EHS', stranding: '7', diameter_in: 0.36, weight_lb_ft: 0.273, rts_lb: 15400 },
];

const key = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');
const specsOf = (s: Std): Record<string, SpecValue> => {
  const o: Record<string, SpecValue> = { code_word: s.code, material: s.material, stranding: s.stranding, diameter_in: s.diameter_in, weight_lb_ft: s.weight_lb_ft, rts_lb: s.rts_lb };
  if (s.area_kcmil != null) o.area_kcmil = s.area_kcmil;
  return o;
};

/** Finds a standard conductor only when an exact code word appears as a whole token, e.g. "tulip_aac", "Drake ACSR", "3_8-7_strand_ehs_steel". */
export function lookupStandardConductor(text: string | undefined): (Std & { specs: Record<string, SpecValue> }) | undefined {
  if (!text) return undefined;
  const t = text.toLowerCase();
  if (/3[\s_/-]*8/.test(t) && /ehs/.test(t)) { const s = STANDARD.find(x => x.code === '3/8 EHS')!; return { ...s, specs: specsOf(s) }; }
  const tokens = new Set(t.split(/[^a-z0-9]+/).filter(Boolean));
  const s = STANDARD.find(x => x.code !== '3/8 EHS' && tokens.has(key(x.code)));
  if (!s) return undefined;
  // A stated material that disagrees with the code word is not resolved.
  const stated = ['acsr', 'aac', 'aaac', 'acar'].find(m => tokens.has(m));
  if (stated && stated !== key(s.material)) return undefined;
  return { ...s, specs: specsOf(s) };
}

export function standardConductorItems(): UniversalItem[] {
  return STANDARD.map(s => ({ id: `std-cond:${key(s.code)}`, category: 'conductor', label: `${s.code} ${s.material} ${s.stranding}`, manufacturer: 'Standard', model: s.code, specs: specsOf(s), raw: { ...s }, source: 'Standard conductor reference' }));
}
