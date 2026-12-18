// Turns the parts used in the current design (imported or drawn) into catalog items
// so they can be matched against libraries. Only recorded values are used; nothing is filled in.
import type { Attachment, PoleState, Span } from '@/components/pole-designer/types';
import { normalizeRecord } from './adapters';
import { lookupStandardConductor } from './standard-conductors';
import type { CatalogCategory, SpecValue, UniversalItem } from './matching';

export interface DesignPart extends UniversalItem { usedBy: string[] }

const KIND_CATEGORY: Partial<Record<string, CatalogCategory>> = {
  crossarm: 'crossarm', insulator: 'insulator', guy: 'attachment', anchor: 'attachment', downguy: 'attachment', spanguy: 'attachment',
};
const clean = (o: Record<string, SpecValue | undefined>) => Object.fromEntries(Object.entries(o).filter(([, v]) => v != null && v !== '')) as Record<string, SpecValue>;
const text = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : undefined);

function partKey(category: CatalogCategory, label: string, specs: Record<string, SpecValue>, mfr?: string, model?: string) {
  return [category, mfr ?? '', model ?? '', label.toLowerCase(), ...Object.entries(specs).sort(([a], [b]) => a.localeCompare(b)).map(([k, v]) => `${k}=${v}`)].join('|');
}

export function designParts(poles: PoleState[], spans: Span[]): DesignPart[] {
  const parts = new Map<string, DesignPart>();
  const add = (category: CatalogCategory, label: string, specs: Record<string, SpecValue>, raw: Record<string, unknown>, usedBy: string, mfr?: string, model?: string) => {
    const k = partKey(category, label, specs, mfr, model);
    const ex = parts.get(k);
    if (ex) { if (!ex.usedBy.includes(usedBy)) ex.usedBy.push(usedBy); return; }
    parts.set(k, { id: `design:${parts.size}`, category, label, manufacturer: mfr, model, specs, raw, source: 'Current design', usedBy: [usedBy] });
  };
  const byId = new Map(poles.map(p => [p.id, p]));
  for (const p of poles) {
    const specs = clean({ material: p.type, species: p.type === 'wood' ? p.species : undefined, class: p.poleClass, height_ft: Number.isFinite(p.height_ft) ? p.height_ft : undefined });
    add('pole', `${p.height_ft ?? '?'} ft ${p.type ?? ''} class ${p.poleClass || '?'}`.replace(/\s+/g, ' '), specs, { type: p.type, species: p.species, poleClass: p.poleClass, height_ft: p.height_ft }, p.label);
    for (const a of p.attachments ?? []) {
      const category = KIND_CATEGORY[a.kind] ?? 'hardware';
      const props = (a.props ?? {}) as Attachment['props'];
      const { specs: s } = normalizeRecord(props as Record<string, unknown>, category);
      if (category === 'hardware' && !s.type) s.type = a.kind;
      add(category, a.name || a.kind, s, { kind: a.kind, name: a.name, ...props }, p.label, text(props.manufacturer), text(props.model) ?? text(props.catalogNumber));
    }
  }
  for (const s of spans) {
    const from = byId.get(s.fromPoleId)?.label ?? '?', to = byId.get(s.toPoleId)?.label ?? '?';
    const std = lookupStandardConductor(s.size);
    const specs = std ? std.specs : clean({ stranding: text(s.size) });
    add('conductor', s.size || s.conductorType, specs, { size: s.size, conductorType: s.conductorType, ...(std ? { resolvedFrom: 'standard code word' } : {}) }, `${from}–${to}`, std ? 'Standard' : undefined, std?.code);
  }
  return [...parts.values()];
}
