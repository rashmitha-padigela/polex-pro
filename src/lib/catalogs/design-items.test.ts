import { describe, it, expect } from 'vitest';
import { designParts } from './design-items';
import { matchCatalog, type UniversalItem } from './matching';
const pole = (id: string, cls: string, extra: any = {}) => ({ id, label: id, type: 'wood', species: 'SYP', height_ft: 45, poleClass: cls, attachments: [], ...extra }) as any;
describe('design parts', () => {
  it('groups identical poles and records where each is used', () => {
    const parts = designParts([pole('P1', '2'), pole('P2', '2'), pole('P3', '3')], []);
    expect(parts.filter(p => p.category === 'pole')).toHaveLength(2);
    expect(parts[0].usedBy).toEqual(['P1', 'P2']);
  });
  it('turns spans into conductor parts with their pole pair', () => {
    const parts = designParts([pole('A', '2'), pole('B', '2')], [{ id: 's', fromPoleId: 'A', toPoleId: 'B', size: 'tulip_aac', conductorType: 'primary' } as any]);
    const c = parts.find(p => p.category === 'conductor')!;
    expect(c.specs.stranding).toBe('19'); expect(c.specs.rts_lb).toBe(6150); expect(c.usedBy).toEqual(['A–B']);
  });
  it('a pole of a different class is not matched', () => {
    const ref: UniversalItem = { id: 'r', category: 'pole', label: 'x', specs: { material: 'wood', species: 'SYP', class: '3', height_ft: 45 }, raw: {}, source: 'lib' };
    expect(matchCatalog(designParts([pole('P1', '2')], []), [ref])[0].status).toBe('missing');
  });
  it('a pole with no recorded height is never an exact match', () => {
    const ref: UniversalItem = { id: 'r', category: 'pole', label: 'x', specs: { material: 'wood', species: 'SYP', class: '2', height_ft: 45 }, raw: {}, source: 'lib' };
    expect(matchCatalog(designParts([pole('P1', '2', { height_ft: NaN })], []), [ref])[0].status).toBe('review');
  });
});
