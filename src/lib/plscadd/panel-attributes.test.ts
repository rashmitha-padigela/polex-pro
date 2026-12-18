import { describe, expect, it } from 'vitest';
import { applyPolePropertyPatch, type PoleState, type Attachment } from '@/components/pole-designer/types';
import { equipmentEnvelope, equipmentMountContacts, equipmentSupport } from '@/components/pole-designer/equipment-geometry';
import { BUILTIN, type CatalogEntry } from './library-catalog';
import { attributeRows } from './attributes';
import { savePanelAttributes, equipmentBottomFt } from './panel-attributes';
import { buildAttributionWorkbook, readAttribution } from './workbook';
import * as XLSX from 'xlsx';
const equipment: Attachment = { id: 't', kind: 'transformer', name: 'Transformer', heightFromTop: 10, rotation_deg: 0, tilt_deg: 0, mountingAngle_deg: 0, props: { kva: 25, weight_lb: 380, mountSide: 'front' } };
const pole: PoleState = { id: 'p', label: 'P1', type: 'wood', height_ft: 40, groundEmbed_ft: 6, poleClass: '4', species: 'SP', layoutX_ft: 0, attachments: [equipment], attributes: { stockNumber: 'existing', species: 'SP', modulus_ksi: 100 } };
const arm: Attachment = { ...equipment, id: 'arm', kind: 'crossarm', name: 'Crossarm', props: { size_ft: 8, mountSide: 'front' } };
const insulator: Attachment = { ...equipment, id: 'ins', kind: 'insulator', name: 'Insulator', props: { type: 'Pin', crossarmId: 'arm', slot: 1, partId: 'original' } };
describe('Selected-feature engineering attributes', () => {
  it('saves crossarm section attributes as numbers without editing other attachments', () => {
    const source = { ...pole, attachments: [arm, insulator] };
    const next = savePanelAttributes([source], [], 'p', 'arm', { size_ft: '10', area_in2: '12.5', ix_in4: '48', normalStress_psi: '8000' }, BUILTIN);
    expect(next.poles[0]?.attachments[0]?.props).toMatchObject({ size_ft: 10, area_in2: 12.5, ix_in4: 48, normalStress_psi: 8000 });
    expect(next.poles[0]?.attachments[1]).toEqual(insulator);
    expect(next.poles[0]?.attachments[0]?.heightFromTop).toBe(10);
  });
  it('saves and workbook-round-trips insulator attributes while preserving its mount and part', () => {
    const next = savePanelAttributes([{ ...pole, attachments: [arm, insulator] }], [], 'p', 'ins', { length_ft: '1.5', weight_lb: '18', capacity_lb: '3500', windArea_ft2: '0.8' }, BUILTIN);
    const result = readAttribution(XLSX.write(buildAttributionWorkbook(next.poles, [], BUILTIN), { type: 'array', bookType: 'xlsx' }));
    expect(result.poles[0]?.attachments[1]?.props).toMatchObject({ length_ft: 1.5, weight_lb: 18, capacity_lb: 3500, windArea_ft2: 0.8, crossarmId: 'arm', slot: 1, partId: 'original' });
    expect(result.poles[0]?.attachments[1]?.id).toBe('ins');
  });
  it.each(['crossarms', 'insulators'] as const)('autofills the %s library rather than equipment', category => {
    const entries: CatalogEntry[] = ([category, 'equipment'] as const).map(c => ({ category: c, label: 'MATCH', stock: '', source: 'library.xlsx', sheet: c, values: { weightlbs: c === category ? 25 : 999 } }));
    const attachment = category === 'crossarms' ? arm : insulator;
    const next = savePanelAttributes([{ ...pole, attachments: [attachment] }], [], 'p', attachment.id, { propertySet: 'MATCH' }, entries);
    expect(next.poles[0]?.attachments[0]?.props.weight_lb).toBe(25);
    expect(next.poles[0]?.attachments[0]?.props.librarySheet).toBe(category);
  });
  it('honors saved manual crossarm azimuth and explicit automatic alignment', () => {
    const manual = savePanelAttributes([{ ...pole, attachments: [arm] }], [], 'p', 'arm', { rotation_deg: '45' }, BUILTIN);
    expect(manual.poles[0]?.attachments[0]).toMatchObject({ rotation_deg: 45, props: { _manualRotation: 1, autoAlignWithConductors: 0 } });
    expect(attributeRows(manual.poles, [])[1]?.values.autoAlign).toBe('No');
    const auto = savePanelAttributes(manual.poles, [], 'p', 'arm', { autoAlign: 'Yes' }, BUILTIN);
    expect(auto.poles[0]?.attachments[0]?.props).toMatchObject({ _manualRotation: 0, autoAlignWithConductors: 1 });
  });
  it('commits pole values and preserves IDs, survey geometry and attachments', () => {
    const next = savePanelAttributes([pole], [], 'p', undefined, { modulus_ksi: '1600', mor_ksi: '8', inclinX_deg: '2.5' }, BUILTIN).poles[0];
    expect(next?.attributes).toMatchObject({ modulus_ksi: 1600, mor_ksi: 8, inclinX_deg: 2.5, stockNumber: 'existing' });
    expect(next?.id).toBe('p'); expect(next?.layoutX_ft).toBe(0); expect(next?.attachments).toEqual(pole.attachments);
    expect(attributeRows(next ? [next] : [], [])[0]?.values.modulus_ksi).toBe(1600);
  });
  it('commits equipment loads without moving its mounting frame', () => {
    const next = savePanelAttributes([pole], [], 'p', 't', { weight_lb: '650', windArea_ft2: '8', iceArea_ft2: '4', dragCoefficient: '1.2' }, BUILTIN).poles[0]?.attachments[0];
    expect(next?.props).toMatchObject({ weight_lb: 650, windArea_ft2: 8, iceArea_ft2: 4, dragCoefficient: 1.2, mountSide: 'front' });
    expect(next?.heightFromTop).toBe(10); expect(next?.rotation_deg).toBe(0);
  });
  it.each(['steel', 'concrete', 'iron'] as const)('removes both stored species values for %s', type => {
    const next = savePanelAttributes([pole], [], 'p', undefined, { type }, BUILTIN).poles[0];
    expect(next?.species).toBeUndefined(); expect(next?.attributes?.species).toBeUndefined();
    expect(applyPolePropertyPatch(pole, { type }).attributes?.species).toBeUndefined();
  });
  it('leaves at least five feet above ground on an embedment edit', () => {
    expect(() => savePanelAttributes([pole], [], 'p', undefined, { groundEmbed_ft: '35.1' }, BUILTIN)).toThrow('5 ft');
    expect(savePanelAttributes([pole], [], 'p', undefined, { groundEmbed_ft: '35' }, BUILTIN).poles[0]?.groundEmbed_ft).toBe(35);
  });
  it('preserves ten-percent plus two feet automatic embedment on height edits', () => {
    const next = savePanelAttributes([pole], [], 'p', undefined, { height_ft: '50', embedPercent: '20', embedConstant_ft: '4' }, BUILTIN).poles[0];
    expect(next?.groundEmbed_ft).toBe(7);
  });
  it('rejects an equipment bottom below the half-foot margin', () => {
    const low = { ...pole, attachments: [{ ...equipment, heightFromTop: 32, props: { height_ft: 2 } }] };
    expect(() => savePanelAttributes([low], [], 'p', 't', { height_ft: '4' }, BUILTIN)).toThrow('0.5 ft');
    const next = savePanelAttributes([low], [], 'p', 't', { height_ft: '3' }, BUILTIN).poles[0]?.attachments[0];
    expect(next && equipmentBottomFt(low, next)).toBe(0.5);
  });
  it('validates vertical offsets without accumulating them', () => {
    expect(() => savePanelAttributes([pole], [], 'p', 't', { verticalOffset_ft: '-30' }, BUILTIN)).toThrow('0.5 ft');
    const first = savePanelAttributes([pole], [], 'p', 't', { verticalOffset_ft: '2' }, BUILTIN);
    const second = savePanelAttributes(first.poles, [], 'p', 't', { verticalOffset_ft: '2' }, BUILTIN);
    expect(second.poles[0]?.attachments[0]?.props.verticalOffset_ft).toBe(2);
  });
  it.each(['weight_lb', 'windArea_ft2', 'iceArea_ft2', 'diameter_ft', 'height_ft'])('rejects negative %s', key => {
    expect(() => savePanelAttributes([pole], [], 'p', 't', { [key]: '-1' }, BUILTIN)).toThrow();
  });
  it('clears an optional attribute without clearing unrelated fields', () => {
    const next = savePanelAttributes([pole], [], 'p', undefined, { modulus_ksi: '' }, BUILTIN).poles[0];
    expect(next?.attributes?.modulus_ksi).toBeUndefined(); expect(next?.attributes?.stockNumber).toBe('existing');
  });
  it('autofills only on explicit selection and keeps later manual overrides', () => {
    const entry: CatalogEntry = { category: 'equipment', label: 'XFMR', stock: 'X1', source: 'library.csv', sheet: 'Equipment', values: { weightlbs: 500, heightft: 3, diameterft: 2 } };
    const first = savePanelAttributes([pole], [], 'p', 't', { propertySet: 'XFMR' }, [entry]);
    const next = savePanelAttributes(first.poles, [], 'p', 't', { weight_lb: '600' }, [entry]).poles[0]?.attachments[0];
    expect(next?.props.weight_lb).toBe(600); expect(next?.props.height_ft).toBe(3);
  });
  it('prioritizes canonical feet and keeps both support endpoints in contact', () => {
    const a = { ...equipment, kind: 'regulator' as const, props: { diameter_ft: 2, height_ft: 3, width_in: 12, height_in: 12 } };
    const size = equipmentEnvelope(a); expect(size).toEqual([2, 3, 2]);
    for (const c of equipmentMountContacts(a, size)) {
      const support = equipmentSupport(0.5, 1.55, c.rearZ, c.x);
      expect(support.endZ).toBeCloseTo(c.rearZ + 0.015);
      expect(support.startZ).toBeCloseTo(0.5 - 1.55 - 0.015);
    }
  });
  it('round-trips manually entered pole and equipment values through the workbook', () => {
    const first = savePanelAttributes([pole], [], 'p', undefined, { modulus_ksi: '1500' }, BUILTIN);
    const next = savePanelAttributes(first.poles, [], 'p', 't', { windArea_ft2: '12.5' }, BUILTIN);
    const book = buildAttributionWorkbook(next.poles, [], BUILTIN);
    const result = readAttribution(XLSX.write(book, { type: 'array', bookType: 'xlsx' }));
    expect(result.poles[0]?.attributes?.modulus_ksi).toBe(1500);
    expect(result.poles[0]?.attachments[0]?.props.windArea_ft2).toBe(12.5);
  });
});