import { describe, expect, it } from 'vitest';
import { applyPolePropertyPatch, dedupePoleAttributes, type PoleState } from '@/components/pole-designer/types';
import { attributeRows, FIELDS } from './attributes';
const base: PoleState = { id: 'p', label: 'P1', type: 'wood', height_ft: 40, groundEmbed_ft: 6, poleClass: '4', species: 'SP', layoutX_ft: 0, attachments: [] };
describe('pole attribute deduplication', () => {
  it('pole schema has unique keys', () => { const keys = FIELDS.poles.map(f => f.key); expect(new Set(keys).size).toBe(keys.length); });
  it('removes copies of root fields and keeps the root value', () => {
    const p = dedupePoleAttributes({ ...base, attributes: { height_ft: 55, species: 'DF', mor_ksi: 8 } });
    expect(p.height_ft).toBe(40); expect(p.species).toBe('SP'); expect(p.attributes).toEqual({ mor_ksi: 8 });
  });
  it('maps alias names onto the canonical field without losing values', () => {
    const p = dedupePoleAttributes({ ...base, attributes: { tipCircumference_in: 21, buttCircumference_in: 33.5, stock_number: 'E40', mor: 8 } });
    expect(p.topCircumference_in).toBe(21); expect(p.circumference6ftFromButt_in).toBe(33.5);
    expect(p.attributes).toEqual({ stockNumber: 'E40', mor_ksi: 8 });
  });
  it('canonical value wins over an alias', () => {
    expect(dedupePoleAttributes({ ...base, attributes: { stockNumber: 'A', partNumber: 'B' } }).attributes).toEqual({ stockNumber: 'A' });
  });
  it('patching keeps poles deduplicated and rows omit internal metadata', () => {
    const p = applyPolePropertyPatch({ ...base, sourceCrs: 'EPSG:4326', attributes: { class: '2' } }, {});
    expect(p.attributes).toEqual({});
    const row = attributeRows([p], [])[0]; expect(row.values.sourceCrs).toBeUndefined(); expect(row.values.poleClass).toBe('4');
  });
});
