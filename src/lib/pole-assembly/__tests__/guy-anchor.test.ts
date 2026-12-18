import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import * as XLSX from 'xlsx';
import { writeFileSync, mkdirSync } from 'node:fs';
import { aboveGroundHeight, type Attachment, type PoleState } from '@/components/pole-designer/types';
import { ANCHOR_ROD_SIZES, applyGuyPatch, guyDimensions, guyGeometry, guyWireSizes, optionsWithSelected } from '../guy-anchor';
import { buildGuyModel, disposeGuyModel } from '../guy-model';
import { rotatePoleOffset } from '../pole-frame';
import { analyzeStructure } from '@/lib/pole-design/analysis-report';
import { analyzeLine, lineTables } from '@/lib/pole-design/line-analysis';
import { attributeRows, updateAttributes } from '@/lib/plscadd/attributes';
import { buildAttributionWorkbook, readAttribution } from '@/lib/plscadd/workbook';
import { buildStructureAnalysisPdf } from '@/lib/pdf/structure-analysis-pdf';
import { buildLineAnalysisPdf } from '@/lib/pdf/line-analysis-pdf';
import { exportNescPdf } from '@/lib/pdf/nesc-report';
import { createDefaultPalette, buildUnitFromPalette, selectEquipment } from '@/lib/corridor/palette';
import { equipmentChoices } from '@/lib/corridor/catalog';
import { toDesign } from '@/lib/corridor/engine';

const guy = (props: Attachment['props'] = {}): Attachment => ({ id: 'g', name: 'Guy', kind: 'guy', heightFromTop: 4, rotation_deg: 0, tilt_deg: 0, mountingAngle_deg: 0,
  props: { guyWireSize: '3/8" EHS', anchorRodSize: '3/4" x 8\'', anchorType: 'Expanding', leadLength_ft: 20, direction_deg: 90, ...props } });
const pole = (g = guy()): PoleState => ({ id: 'p', label: 'P', type: 'wood', height_ft: 40, groundEmbed_ft: 6, poleClass: '4', species: 'SP', layoutX_ft: 100, layoutZ_ft: 200,
  topCircumference_in: 21, circumference6ftFromButt_in: 33.5, attributes: { mor_ksi: 8, density_lb_ft3: 50 }, attachments: [g] });
const opts = { district: 'light' as const, grade: 'C' as const };

describe('Guy & Anchor synchronized dimensions', () => {
  it('includes each sourced strand diameter, sorted without duplicates', () => {
    const sizes = guyWireSizes();
    for (const size of ['3/16" EHS', '7/32" EHS', '1/4" EHS', '9/32" EHS', '5/16" EHS', '3/8" EHS', '7/16" EHS', '1/2" EHS', '9/16" EHS', '5/8" EHS', '3/4" EHS (19-wire)', '7/8" EHS (19-wire)', '1" EHS (19-wire)']) expect(sizes).toContain(size);
    expect(new Set(sizes).size).toBe(sizes.length);
    const d = sizes.map(size => guyDimensions({ guyWireSize: size }).wireDiameter_in);
    expect(d).toEqual([...d].sort((a, b) => Number(a) - Number(b)));
  });
  it('keeps imported or custom sizes available without changing them', () => {
    expect(guyWireSizes('0.42" HS custom')).toContain('0.42" HS custom');
    expect(optionsWithSelected(ANCHOR_ROD_SIZES, '1-1/4" x 11\'')).toContain('1-1/4" x 11\'');
    expect(guyDimensions({ guyWireSize: '0.42" HS custom', anchorRodSize: '1-1/4" x 11\'' })).toEqual({ wireDiameter_in: 0.42, rodDiameter_in: 1.25, rodLength_ft: 11 });
  });
  it.each(ANCHOR_ROD_SIZES)('uses the selected rod %s in actual cylinder dimensions', size => {
    const a = guy(applyGuyPatch({}, { guyWireSize: '3/8" EHS', anchorRodSize: size, leadLength_ft: 20, direction_deg: 90 }));
    const p = pole(a), d = guyDimensions(a.props), model = buildGuyModel(a, p, aboveGroundHeight(p), new THREE.MeshStandardMaterial());
    const rod = model.getObjectByName('anchor-rod');
    expect(rod).toBeInstanceOf(THREE.Mesh);
    if (!(rod instanceof THREE.Mesh) || !(rod.geometry instanceof THREE.CylinderGeometry)) throw new Error('Missing rod cylinder');
    expect(rod.geometry.parameters.height).toBeCloseTo(Number(d.rodLength_ft), 12);
    expect(rod.geometry.parameters.radiusTop).toBe(Number(d.rodDiameter_in) / 24);
    disposeGuyModel(model);
  });
  it('updates strand diameter and strength together, removing stale generic capacity', () => {
    const next = applyGuyPatch(guy().props, { guyWireSize: '5/8" EHS' });
    expect(next.guyDiameter_in).toBe(0.625); expect(next.guyRbs_lb).toBe(42400); expect(next.guyWeight_lb_per_ft).toBe(0.813);
    const changed = applyGuyPatch({ ...next, capacity_lb: 999999 }, { guyWireSize: '1/4" EHS' });
    expect(changed.capacity_lb).toBeUndefined(); expect(changed.guyRbs_lb).toBe(6650);
  });
  it('does not invent the ambiguous supplier strength or anchor holding capacity', () => {
    const props = applyGuyPatch({ guyRbs_lb: 42400 }, { guyWireSize: '9/16" EHS', anchorRodSize: '1" x 10\'' });
    expect(props.guyRbs_lb).toBeUndefined(); expect(props.anchorHoldingCapacity_lb).toBeUndefined();
    expect(analyzeStructure(pole(guy(props)), [], opts).components.find(c => c.id === 'g')?.usage_pct).toBeNull();
  });
  it('updates wire geometry and engineering usage from the same selected strand', () => {
    const small = guy(applyGuyPatch({}, { guyWireSize: '1/4" EHS', anchorRodSize: '3/4" x 8\'' }));
    const large = { ...small, props: applyGuyPatch(small.props, { guyWireSize: '5/8" EHS' }) };
    const a = analyzeStructure(pole(small), [], opts).components.find(c => c.id === 'g');
    const b = analyzeStructure(pole(large), [], opts).components.find(c => c.id === 'g');
    expect(a?.capacity_lb).toBe(6650); expect(b?.capacity_lb).toBe(42400);
    expect(b?.demand_lb).toBe(a?.demand_lb); expect(Number(b?.usage_pct)).toBeLessThan(Number(a?.usage_pct));
    const model = buildGuyModel(large, pole(large), 34, new THREE.MeshStandardMaterial());
    const wire = model.getObjectByName('guy-wire');
    if (!(wire instanceof THREE.Mesh) || !(wire.geometry instanceof THREE.CylinderGeometry)) throw new Error('Missing wire cylinder');
    expect(wire.geometry.parameters.radiusTop).toBe(0.625 / 24); disposeGuyModel(model);
  });
  it('uses surveyed world anchors and vertical offsets identically in models and analysis', () => {
    const a = guy({ anchorX_ft: 112, anchorZ_ft: 216, anchorY_ft: -2 }), p = { ...pole(a), headingDeg: 37 };
    const geom = guyGeometry(p, a, 30); expect(geom.lead).toBe(20); expect(geom.rise).toBe(32);
    const model = buildGuyModel(a, p, 34, new THREE.MeshStandardMaterial());
    const end = model.userData['end'] as number[];
    const world = rotatePoleOffset({ x: end[0] ?? NaN, y: end[1] ?? NaN, z: end[2] ?? NaN }, p);
    expect(world.x).toBeCloseTo(12); expect(world.z).toBeCloseTo(16); expect(world.y).toBe(-2); disposeGuyModel(model);
  });
  it('applies numeric and bulk size edits without disturbing other attachments', () => {
    const p = pole();
    const rows = attributeRows([p], []).filter(r => r.attachmentId === 'g');
    const next = updateAttributes([p], [], rows, { guyWireSize: '5/8" EHS', anchorRodSize: '1" x 10\'' }, []);
    expect(next.poles[0]?.attachments[0]?.props.guyDiameter_in).toBe(0.625);
    expect(next.poles[0]?.attachments[0]?.props.anchorRodLength_ft).toBe(10);
    expect(p.attachments[0]?.props.anchorRodSize).toBe('3/4" x 8\'');
    const numeric = applyGuyPatch(guy().props, { anchorRodLength_ft: 9.5 });
    expect(guyDimensions(numeric).rodLength_ft).toBe(9.5);
  });
  it('round trips custom dimensions and ratings through saved attribution data', () => {
    const p = pole(guy({ guyWireSize: '0.42" custom', guyDiameter_in: 0.42, anchorRodSize: '1-1/4" x 11\'', guyRbs_lb: 12345 }));
    const book = buildAttributionWorkbook([p], [], []);
    const restored = readAttribution(XLSX.write(book, { type: 'array', bookType: 'xlsx' }));
    expect(restored.poles[0]?.attachments[0]?.props).toEqual(p.attachments[0]?.props);
  });
  it('carries selected catalog properties through corridor creation and handoff', () => {
    const choice = equipmentChoices('guyWires').find(c => c.attributes.guyWireSize === '5/8" EHS');
    if (!choice) throw new Error('Missing catalog strand');
    const palette = selectEquipment(createDefaultPalette(), 'guyWires', choice.id);
    palette.equipment.guyWires.enabled = true; palette.equipment.guyWires.attributes['lead_ft'] = 20;
    const unit = buildUnitFromPalette('c', palette);
    expect(unit.guys[0]?.size).toBe('5/8" EHS');
    const design = toDesign([{ id: 'c', label: 'C', lat: 30, lng: -97, height_ft: 40, poleClass: '4', groundElev_ft: 100, templateId: 'dist-tangent', rotationOffset_deg: 0, unit }], { conductorId: '336 ACSR', neutralId: '1/0 ACSR', tensionPctRTS: 0.2 });
    const props = design.poles[0]?.attachments.find(a => a.kind === 'guy')?.props;
    expect(props?.guyWireSize).toBe('5/8" EHS'); expect(props?.guyRbs_lb).toBe(42400); expect(props?.guyDiameter_in).toBe(0.625);
  });
  it('feeds selected dimensions and calculated values into report tables and generates all PDFs', async () => {
    const p = pole(guy(applyGuyPatch({}, { guyWireSize: '5/8" EHS', anchorRodSize: '1" x 10\'' })));
    const report = analyzeLine([p], [], opts), table = lineTables(report).find(t => t.title === 'Guy Forces');
    expect(table?.rows[0]?.[8]).toBe(report.guys[0]?.demand_lb);
    expect(table?.rows[0]?.[9]).toBe(42400);
    expect(guyDimensions(p.attachments[0]?.props ?? {}).rodLength_ft).toBe(10);
    const files = { structure: buildStructureAnalysisPdf(p, [], opts).output('arraybuffer'), line: buildLineAnalysisPdf(report).output('arraybuffer'), nesc: await exportNescPdf([p], [], [], []).arrayBuffer() };
    for (const data of Object.values(files)) expect(data.byteLength).toBeGreaterThan(1000);
    const dir = process.env['GUY_REPORT_DIR'];
    if (dir) { mkdirSync(dir, { recursive: true }); for (const [name, data] of Object.entries(files)) writeFileSync(`${dir}/${name}.pdf`, new Uint8Array(data)); }
  });
});