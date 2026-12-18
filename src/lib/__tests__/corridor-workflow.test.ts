import { describe, expect, it } from 'vitest';
import { createDefaultPalette, instantiatePoleFromPalette, selectPaletteUnit, validatePalette, selectEquipment, changePoleUnit } from '@/lib/corridor/palette';
import { catalogChoices, equipmentChoices, catalogIdentity, assemblyChoices, unitForAngle } from '@/lib/corridor/catalog';
import { loadCatalog, type CatalogEntry } from '@/lib/plscadd/library-catalog';
import { libraryPatch } from '@/lib/plscadd/attributes';
import { ASSEMBLY_UNITS } from '@/components/pole-designer/insulators';
import { attachmentsForUnit } from '@/lib/unit-placement';
import { aboveGroundHeight, type Attachment } from '@/components/pole-designer/types';
import { toDesign, autoHeadingDeg, type CorridorPole } from '@/lib/corridor/engine';
import { localAnchor } from '@/lib/exporters/scene-geometry';
import { poleBodyRadii } from '@/lib/pole-assembly/pole-frame';
import { createCorridorProjection, suggestUtmCrs, latLngToTile, tileToLatLng } from '@/lib/corridor/coords';
import { buildCorridorSpans, insertPoleIntoSpan, removePolesAndMerge } from '@/lib/corridor/spans';
import { computeVisibleTiles } from '@/components/corridor/CorridorBasemap3D';
import { catenaryPoints } from '@/lib/corridor/curves';
import { measureCorridorPoints } from '@/lib/corridor/terrain';
import { CONDUCTOR_LIBRARY } from '@/lib/conductors';
const origin = { lat: 39.76841234, lng: -86.15811234 };
const settings = { conductorId: '336 ACSR', neutralId: '1/0 ACSR', tensionPctRTS: 0.2 };
const proj = createCorridorProjection(suggestUtmCrs(origin.lat, origin.lng), origin);
function place(code = 'C1', x = 0, poles: CorridorPole[] = []) { const ll = proj.sceneFtToLatLng(x, 0); const en = proj.latLngToProjected(ll.lat, ll.lng); return instantiatePoleFromPalette(selectPaletteUnit(createDefaultPalette(), code), { ...ll, ...en, crsId: proj.crs.id, groundElev_ft: 700 }, poles); }

describe('Catalog-only corridor integration', () => {
  it('uses identical existing pole items, identities and order', () => { expect(catalogChoices('poles').map(c => c.id)).toEqual(loadCatalog().filter(e => e.category === 'poles').map(catalogIdentity)); });
  it('uses identical unit and conductor codes and order', () => { expect(assemblyChoices().map(c => c.id)).toEqual(ASSEMBLY_UNITS.map(u => u.code)); expect(equipmentChoices('conductorPhase').map(c => c.id)).toEqual(CONDUCTOR_LIBRARY.map(c => c.id)); });
  it('blocks an unavailable pole catalog entry', () => { const p = createDefaultPalette(); p.poleCatalogId = 'missing'; expect(validatePalette(p).valid).toBe(false); expect(() => instantiatePoleFromPalette(p, { ...origin, easting: 0, northing: 0, crsId: proj.crs.id }, [])).toThrow(); });
  it('blocks unavailable equipment instead of inventing dimensions', () => { const p = createDefaultPalette(); p.equipment.transformer.enabled = true; p.equipment.transformer.propertySet.catalogCode = 'invented-transformer'; expect(validatePalette(p).valid).toBe(false); });
  it('blocks orphaned crossarm-mounted insulators', () => { const p = createDefaultPalette(); p.equipment.crossarms.enabled = false; expect(validatePalette(p).valid).toBe(false); });
  it('does not invent deflection angle ranges', () => { expect(unitForAngle('C1', 30, []).code).toBe('C1'); expect(unitForAngle('C1', 30, []).verified).toBe(false); });
  it('uses explicit catalog deflection ranges only', () => { const e: CatalogEntry = { category: 'equipment', label: 'rule', stock: '', sheet: 'company', source: 'test', values: { assemblyunit: 'C2', mindeflectiondeg: 5, maxdeflectiondeg: 30 } }; expect(unitForAngle('C1', 30, [e])).toEqual({ code: 'C2', verified: true }); expect(unitForAngle('C1', 31, [e]).verified).toBe(false); });
  for (const code of ['C1', 'C2', 'C3']) it(`${code}: uses the same Design attachment positions and catalog dimensions`, () => {
    const palette = selectPaletteUnit(createDefaultPalette(), code); const p = place(code); const actual = toDesign([p], settings, proj).poles[0]; if (!actual) throw new Error('Pole missing');
    const shared = attachmentsForUnit(code); const actualAtts = actual.attachments;
    expect(actualAtts).toHaveLength(shared.length);
    const expected = shared.map((a, i) => {
      const chosen = a.kind === 'crossarm' ? equipmentChoices('crossarms').find(c => c.id === palette.equipment.crossarms.propertySet.catalogCode) : equipmentChoices(a.props['type'] === 'Line Post Insulator' ? 'insulatorPost' : 'insulatorPin').find(c => c.attributes['type'] === a.props['type']);
      return { ...a, id: actualAtts[i]?.id ?? a.id, props: { ...a.props, ...(chosen?.attributes ?? {}), ...(typeof a.props['crossarmId'] === 'string' ? { crossarmId: actualAtts[shared.findIndex(x => x.id === a.props['crossarmId'])]?.id ?? '' } : {}) } } as Attachment;
    });
    for (const [i, a] of actualAtts.entries()) { const e = expected[i]; if (!e) throw new Error('Attachment missing'); expect(a.heightFromTop).toBe(e.heightFromTop); const aa = localAnchor(a, aboveGroundHeight(actual), actual.type, actualAtts, undefined, undefined, false, actual), ee = localAnchor(e, aboveGroundHeight(actual), actual.type, expected, undefined, undefined, false, actual); expect(aa.distanceTo(ee)).toBeLessThan(1e-9); }
    expect(actualAtts.filter(a => a.kind === 'insulator')).toHaveLength(3); expect(actualAtts.filter(a => a.kind === 'crossarm')).toHaveLength(code === 'C3' ? 0 : 1);
  });
  it('catalog taper includes the embedded length and measured circumference', () => { const p = place(); const d = toDesign([p], settings, proj).poles[0]; if (!d) throw new Error('Pole missing'); expect(aboveGroundHeight(d)).toBe(38.5); const r = poleBodyRadii(d); expect(r.top).toBeCloseTo(39 / (24 * Math.PI), 9); expect(r.bottom).toBeGreaterThan(r.top); });
  it('unit replacement reconnects spans without changing coordinates or unrelated assets', () => { const a = place(), b = place('C1', 328, [a]); const next = changePoleUnit(b, 'C3'); expect(next.id).toBe(b.id); expect(next.lat).toBe(b.lat); expect(next.lng).toBe(b.lng); expect(next.unit?.crossarms).toHaveLength(0); const spans = buildCorridorSpans([a, next], settings, 'everyday', proj); expect(spans[0]?.links).toHaveLength(3); for (const l of spans[0]?.links ?? []) expect(next.unit?.designAttachments?.some(i => i.id === l.toAttachmentId)).toBe(true); });
  it('split and merge preserve conductor connectivity and unique attachment identities', () => { const a = place(), b = place('C1', 328, [a]), mid = place('C1', 164, [a, b]); const split = insertPoleIntoSpan([a,b], `${a.id}->${b.id}`, mid); expect(buildCorridorSpans(split, settings, 'everyday', proj)).toHaveLength(2); expect(removePolesAndMerge(split, new Set([mid.id]))).toEqual([a,b]); const ids = split.flatMap(p => p.unit?.designAttachments?.map(a => a.id) ?? []); expect(new Set(ids).size).toBe(ids.length); });
  it('unticked non-unit equipment is never instantiated', () => { const p = place('C3'); expect(p.unit?.crossarms).toHaveLength(0); expect(p.unit?.equipment).toHaveLength(0); expect(p.unit?.guys).toHaveLength(0); });
});
describe('Corridor accuracy and true sag', () => {
  it('crossarm heading follows the incoming/outgoing travel bisector', () => {
    const a = place(), b = place('C1', 100, [a]);
    const ll = proj.sceneFtToLatLng(186.60254, -50); const c = { ...place('C1', 200, [a,b]), ...ll };
    expect(autoHeadingDeg([a,b,c], 1)).toBeCloseTo(105, 1);
  });
  it('rejects an unavailable required grid shift rather than silently ignoring it', () => {
    expect(() => createCorridorProjection({ ...proj.crs, grid_file_id: 'private-grid' }, origin)).toThrow(/grid/);
  });

  it('round-trips full-precision Latitude/Longitude within 1 mm', () => { const ll = { lat: 39.7784567891, lng: -86.1581432199 }; const scene = proj.latLngToSceneFt(ll.lat, ll.lng), back = proj.sceneFtToLatLng(scene.x_ft, scene.z_ft); expect(Math.hypot((back.lat - ll.lat) * 111320, (back.lng - ll.lng) * 85000)).toBeLessThan(0.001); });
  it('rejects invalid geographic coordinates rather than returning zeros', () => { expect(() => proj.latLngToProjected(91, 0)).toThrow(); expect(() => proj.latLngToProjected(0, NaN)).toThrow(); });
  it('rejects unknown projection definitions instead of substituting Web Mercator', () => { expect(() => createCorridorProjection({ ...suggestUtmCrs(40, -86), id: 'EPSG:99999999', proj4: null }, origin)).toThrow(); });
  it('applies combined grid-to-ground scale consistently and reversibly', () => { const scaled = createCorridorProjection(proj.crs, origin, 'Local', 0.9999); const p = proj.sceneFtToLatLng(100 / 0.3048, 0), s = scaled.latLngToSceneFt(p.lat, p.lng); expect(s.x_ft * 0.3048).toBeCloseTo(100 * proj.combinedFactor / 0.9999, 5); expect(scaled.sceneFtToLatLng(s.x_ft, s.z_ft).lat).toBeCloseTo(p.lat, 10); });
  it('100 m span uses the same horizontal length in 2D and 3D measurements', () => { const a = place(), b = place('C1', 100 / 0.3048, [a]); const sp = buildCorridorSpans([a,b], settings, 'everyday', proj)[0]; if (!sp) throw new Error('Span missing'); const m = measureCorridorPoints({ x: 0, y: 700, z: 0 }, { x: 100 / 0.3048, y: 700, z: 0 }); expect(sp.horizontal_ft * 0.3048).toBeCloseTo(100, 6); expect(m.horizontal_ft).toBeCloseTo(sp.horizontal_ft, 6); expect(m.slope_ft).toBeCloseTo(sp.horizontal_ft, 6); });
  it('missing elevation cannot produce a fabricated slope distance', () => { expect(measureCorridorPoints({ x: 0, y: null, z: 0 }, { x: 10, y: 0, z: 0 }).slope_ft).toBeNull(); });
  it('reprojects an exact tile UV to the identical pole coordinate', () => { const f = latLngToTile(origin.lat, origin.lng, 20), ll = tileToLatLng(20, f.tx, f.ty), v = proj.latLngToSceneFt(ll.lat, ll.lng); expect(Math.hypot(v.x_ft, v.z_ft) * 0.3048).toBeLessThan(0.001); });
  it('bounds visible tile requests even for long corridors', () => { expect(computeVisibleTiles([{ lat: 40, lng: -86 }, { lat: 41, lng: -85 }], origin, 'satellite', 20).length).toBeLessThanOrEqual(25); });
  it('catenary preserves unequal endpoints and exact 5 ft mid-chord sag', () => { const pts = catenaryPoints([0,40,0], [200,50,0], 5); expect(pts[0]).toEqual([0,40,0]); expect(pts[48]).toEqual([200,50,0]); expect(pts[24]?.[1]).toBeCloseTo(40, 8); });
  it('zero sag is straight and invalid sag is not replaced with a guessed curve', () => { expect(catenaryPoints([0,0,0], [100,0,0], 0)).toHaveLength(2); expect(catenaryPoints([0,0,0], [100,0,0], NaN)).toHaveLength(0); });
});
