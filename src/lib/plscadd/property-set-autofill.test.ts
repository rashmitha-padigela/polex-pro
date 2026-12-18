import { describe, expect, it } from 'vitest';
import type { PoleState } from '@/components/pole-designer/types';
import { BUILTIN, findEntry } from './library-catalog';
import { attributeRows, updateAttributes } from './attributes';

const pole: PoleState = { id: 'p', label: 'P1', type: 'steel', height_ft: 30, groundEmbed_ft: 5, poleClass: '', layoutX_ft: 0, attachments: [] };
const pick = (set: string) => {
  const row = attributeRows([pole], [])[0];
  return updateAttributes([pole], [], [row], { propertySet: set }, BUILTIN).poles[0];
};

describe('property set autofill', () => {
  it.each([
    ['SP-4-40', 'Class 4', 40, 21, 33.5, 6],
    ['SP-1-45', 'Class 1', 45, 27, 43, 6.5],
    ['SP-10-25', 'Class 10', 25, 12, 15, 4.5],
    ['SP-H4-40', 'Class H4', 40, 35, 51, 6],
  ])('%s fills every pole field', (set, cls, h, tip, butt, embed) => {
    const p = pick(set);
    expect(p).toMatchObject({ type: 'wood', poleClass: cls, height_ft: h, species: 'SP', topCircumference_in: tip, circumference6ftFromButt_in: butt, groundEmbed_ft: embed });
    expect(p.attributes).toMatchObject({ propertySet: set, materialPropertySet: 'SP-Southern Pine', modulus_ksi: 1800, mor_ksi: 8, density_lb_ft3: 60, dragCoefficient: 1 });
  });
  it('restores stock numbers the spreadsheet stored as dates', () => {
    expect(findEntry(BUILTIN, 'poles', 'SP-4-40')?.stock).toBe('4-40');
    expect(findEntry(BUILTIN, 'poles', '3-45')?.label).toBe('SP-3-45');
    expect(pick('1-100').attributes?.stockNumber).toBe('1-100');
  });
  it('explicit material choice wins over the species default', () => {
    const row = attributeRows([pole], [])[0];
    const p = updateAttributes([pole], [], [row], { propertySet: 'SP-4-40', materialPropertySet: 'DF-Douglas Fir' }, BUILTIN).poles[0];
    expect(p.attributes).toMatchObject({ materialPropertySet: 'DF-Douglas Fir', modulus_ksi: 1920 });
  });
});
