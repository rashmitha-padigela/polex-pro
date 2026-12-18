import { describe, it, expect } from 'vitest';
import { compareItems, matchCatalog, findDuplicates, canMapManually, type UniversalItem } from './matching';
import { normalizeRecord, recordsFromJson, buildItems } from './adapters';
const pole = (id: string, specs: UniversalItem['specs'], extra: Partial<UniversalItem> = {}): UniversalItem => ({ id, category: 'pole', label: 'Pole 45-2', specs, raw: {}, source: 't', ...extra });
const base = { species: 'SYP', class: '2', height_ft: 45, mor_psi: 8000 };
describe('catalog matching', () => {
  it('never matches on name alone', () => expect(compareItems(pole('a', {}), pole('b', {})).verdict).toBe('review'));
  it('rejects different pole class', () => expect(compareItems(pole('a', base), pole('b', { ...base, class: '3' })).verdict).toBe('incompatible'));
  it('rejects lower strength', () => expect(compareItems(pole('a', base), pole('b', { ...base, mor_psi: 7400 })).verdict).toBe('incompatible'));
  it('accepts higher strength as compatible', () => expect(compareItems(pole('a', base), pole('b', { ...base, mor_psi: 8500 })).verdict).toBe('compatible'));
  it('rejects 1% height difference', () => expect(compareItems(pole('a', base), pole('b', { ...base, height_ft: 45.5 })).verdict).toBe('incompatible'));
  it('flags missing spec for review', () => expect(compareItems(pole('a', base), pole('b', { species: 'SYP', class: '2', height_ft: 45 })).verdict).toBe('review'));
  it('same part number with different specs is a conflict', () => {
    const r = compareItems(pole('a', base, { manufacturer: 'X', model: 'P1' }), pole('b', { ...base, class: '3' }, { manufacturer: 'X', model: 'P1' }));
    expect(r.verdict).toBe('conflict'); expect(canMapManually(r)).toBe(false);
  });
  it('exact when part and specs agree', () => expect(compareItems(pole('a', base, { manufacturer: 'X', model: 'P1' }), pole('b', base, { manufacturer: 'x', model: 'p1' })).verdict).toBe('exact'));
  it('reports missing items', () => expect(matchCatalog([pole('a', base)], [pole('b', { ...base, class: '4' })])[0].status).toBe('missing'));
  it('ambiguous equal matches need review', () => expect(matchCatalog([pole('a', base)], [pole('b', base), pole('c', base)])[0].status).toBe('review'));
  it('duplicates need identical specs, not names', () => {
    expect(findDuplicates([pole('a', base), pole('b', base, { label: 'Other' })])).toHaveLength(1);
    expect(findDuplicates([pole('a', base), pole('b', { ...base, class: '3' })])).toHaveLength(0);
  });
  it('converts metric units and rejects unknown units', () => {
    const { specs, report } = normalizeRecord({ 'Diameter (mm)': 25.4, 'RTS (kN)': 100, 'Weight (furlong)': 3 }, 'conductor');
    expect(specs.diameter_in).toBeCloseTo(1); expect(specs.rts_lb).toBeCloseTo(22480.9, 0); expect(report.rejected).toHaveLength(1);
  });
  it('keeps unclassified records', () => {
    const p = buildItems(recordsFromJson({ wires: [{ name: 'A', diameter: 0.5 }], misc: [{ foo: 1 }] }), 'f');
    expect(p.items[0].category).toBe('conductor'); expect(p.unclassified).toHaveLength(1);
  });
});
