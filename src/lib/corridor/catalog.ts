/** Adapters only: every selectable item is read from the Design View's existing sources. */
import { loadCatalog, valueOf, type CatalogEntry, type Category } from '@/lib/plscadd/library-catalog';
import { libraryPatch } from '@/lib/plscadd/attributes';
import { ASSEMBLY_UNITS, INSULATOR_CATALOG } from '@/components/pole-designer/insulators';
import { partsFor, partProps } from '@/lib/parts-library';
import { CONDUCTOR_LIBRARY } from '@/lib/conductors';
import type { EquipmentItemKey, CorridorPoleMaterial } from './palette';

export const catalogIdentity = (e: CatalogEntry) => `${e.category}:${e.sheet}:${e.label}`;
export function catalogEntry(id: string, entries = loadCatalog()) { return entries.find(e => catalogIdentity(e) === id); }
export function catalogChoices(category: Category, entries = loadCatalog()) {
  return entries.filter(e => e.category === category).map(e => ({ id: catalogIdentity(e), label: e.label, code: e.stock || e.label, entry: e }));
}
export function poleChoices(material: CorridorPoleMaterial, entries = loadCatalog()) {
  // The reference pole library explicitly contains wood poles only. Do not relabel it as steel/FRP.
  return material === 'wood' ? catalogChoices('poles', entries) : [];
}
export function poleFields(id: string, entries = loadCatalog()) {
  const entry = catalogEntry(id, entries);
  if (!entry || entry.category !== 'poles') return null;
  const p = libraryPatch(entry);
  return { height_ft: Number(p['height_ft']), poleClass: String(p['poleClass'] ?? ''), speciesOrGrade: String(p['species'] ?? ''), embedment_ft: Number(p['groundEmbed_ft']), entry };
}
export function assemblyChoices() { return ASSEMBLY_UNITS.map(u => ({ id: u.code, label: u.description, code: u.code })); }
export function conductorChoices() { return CONDUCTOR_LIBRARY.map(c => ({ id: c.id, label: c.id, code: c.codeWord, attributes: { size: c.id, stranding: c.stranding, diameter_in: c.diameter_in, weight_lbft: c.weight_lb_per_ft, rts_lb: c.ratedStrength_lb } })); }
const categoryByKey: Partial<Record<EquipmentItemKey, Category>> = { crossarms: 'crossarms', guyWires: 'guys', anchors: 'guys', braces: 'equipment', transformer: 'equipment', fuseCutout: 'equipment', switchDevice: 'equipment', recloser: 'equipment', arrester: 'equipment', capacitor: 'equipment', streetLight: 'equipment', telecom: 'equipment', riser: 'equipment', grounding: 'equipment' };
const kindPattern: Partial<Record<EquipmentItemKey, RegExp>> = { braces: /brace/i, anchors: /anchor|helix/i, transformer: /transformer/i, fuseCutout: /fuse|cutout/i, switchDevice: /switch|disconnect/i, recloser: /recloser/i, arrester: /arrester/i, capacitor: /capacitor/i, streetLight: /light|luminaire/i, telecom: /antenna|fiber|coax|telecom/i, riser: /riser|conduit/i, grounding: /ground/i };
export function equipmentChoices(key: EquipmentItemKey, entries = loadCatalog()): { id: string; label: string; code: string; attributes: Record<string, string | number> }[] {
  if (key.startsWith('conductor')) return conductorChoices();
  if (key.startsWith('insulator')) {
    const family = key === 'insulatorPin' ? 'pin' : key === 'insulatorPost' ? 'post' : key === 'insulatorSuspension' ? 'suspension' : 'deadend';
    const defaults = INSULATOR_CATALOG.filter(i => i.family === family).map(i => ({ id: i.id, label: i.id, code: i.id, attributes: { type: i.id, height_in: i.geometry.height_in, diameter_in: i.geometry.diameter_in, material: i.material, voltageRating_kV: i.voltageRating_kV } as Record<string, string | number> }));
    const parts = partsFor('insulator').filter(p => INSULATOR_CATALOG.some(i => i.family === family && i.id === p.props['type'])).map(p => ({ id: p.id, label: p.name, code: p.id, attributes: partProps(p) }));
    return [...defaults, ...parts];
  }
  const category = categoryByKey[key];
  if (!category) return [];
  const parts = key === 'crossarms' || key === 'guyWires' ? partsFor(key === 'crossarms' ? 'crossarm' : 'guy').map(p => ({ id: p.id, label: p.name, code: p.id, attributes: partProps(p) })) : [];
  return [...catalogChoices(category, entries).filter(c => !kindPattern[key] || kindPattern[key]?.test(`${c.label} ${c.entry.sheet}`)).map(c => ({ id: c.id, label: c.label, code: c.code, attributes: libraryPatch(c.entry) })), ...parts];
}
/** Only explicit numeric angle ranges may select a different unit; descriptions are not rules. */
export function unitForAngle(current: string, angle: number, entries = loadCatalog()): { code: string; verified: boolean } {
  const candidates = entries.flatMap(e => {
    const code = valueOf(e, 'Assembly Unit', 'Unit Code');
    const low = valueOf(e, 'Min Deflection (deg)'); const high = valueOf(e, 'Max Deflection (deg)');
    return typeof code === 'string' && typeof low === 'number' && typeof high === 'number' && ASSEMBLY_UNITS.some(u => u.code === code) && angle >= low && angle <= high ? [code] : [];
  });
  return candidates.length === 1 ? { code: candidates[0] ?? current, verified: true } : { code: current, verified: false };
}
