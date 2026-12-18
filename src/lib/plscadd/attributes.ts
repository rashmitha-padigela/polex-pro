import { aboveGroundHeight, applyPolePropertyPatch, dedupePoleAttributes, renamePole, type PoleState, type Span, type Attachment } from '@/components/pole-designer/types';
import { applyGuyPatch, guyWireSizes, ANCHOR_ROD_SIZES } from '@/lib/pole-assembly/guy-anchor';
import { findEntry, valueOf, type CatalogEntry, type Category } from './library-catalog';

export type Tab = 'poles' | 'crossarms' | 'insulators' | 'guys' | 'equipment' | 'spans' | 'joints';
export const TABS: { id: Tab; label: string }[] = [{ id: 'poles', label: 'Poles' }, { id: 'crossarms', label: 'Crossarms' }, { id: 'insulators', label: 'Insulators' }, { id: 'guys', label: 'Guys & Anchors' }, { id: 'equipment', label: 'Equipment' }, { id: 'spans', label: 'Conductors & Spans' }, { id: 'joints', label: 'Joints & Vangs' }];
export interface Field { key: string; label: string; kind?: 'number' | 'enum'; options?: string[]; readonly?: boolean }
const f = (key: string, label: string, kind?: Field['kind'], options?: string[]): Field => ({ key, label, kind, options });
const prop = f('propertySet', 'Property Set');
const position = [f('rotation_deg', 'Azimuth (deg)', 'number'), f('heightFromTop', 'Distance from Tip (ft)', 'number')];
export const FIELDS: Record<Tab, Field[]> = {
  poles: [f('label', 'Pole Label'), f('type', 'Type', 'enum', ['wood', 'steel', 'concrete', 'iron']), f('height_ft', 'Height (ft)', 'number'), f('poleClass', 'Class'), f('species', 'Species'), prop, f('stockNumber', 'Stock Number'), f('materialPropertySet', 'Material Property Set'), f('tipLabel', 'Tip Label'), f('baseJoint', 'Base Joint'), f('attachLabels', 'Attachment Labels'), f('groundEmbed_ft', 'Embed (ft)', 'number'), f('layoutX_ft', 'Base X (ft)', 'number'), f('layoutZ_ft', 'Base Y (ft)', 'number'), f('groundElevation_ft', 'Base Z (ft)', 'number'), f('gpsLat', 'Latitude', 'number'), f('gpsLng', 'Longitude', 'number'), f('headingDeg', 'Heading (deg)', 'number'), f('inclinX_deg', 'Inclin X (deg)', 'number'), f('inclinY_deg', 'Inclin Y (deg)', 'number'), f('embedPercent', 'Embed % Override', 'number'), f('embedConstant_ft', 'Embed C Override (ft)', 'number'), f('topCut_ft', 'Top Cut (ft)', 'number'), f('bottomCut_ft', 'Bottom Cut (ft)', 'number'), f('pushBrace', 'Push Brace', 'enum', ['Yes', 'No']), f('baseConnect', 'Base Connect'), f('topCircumference_in', 'Tip Circum (in)', 'number'), f('circumference6ftFromButt_in', 'Circum at 6 ft (in)', 'number'), f('modulus_ksi', 'E (ksi)', 'number'), f('mor_ksi', 'MOR (ksi)', 'number'), f('density_lb_ft3', 'Density (lb/ft³)', 'number'), f('dragCoefficient', 'Drag Coef.', 'number'), f('ultimateLoad_kips', 'Ultimate Load (kips)', 'number')],
  crossarms: [f('name', 'Arm Label'), prop, f('size_ft', 'Length (ft)', 'number'), f('depth_in', 'Depth (in)', 'number'), f('thickness_in', 'Width (in)', 'number'), f('weight_lb', 'Weight (lb)', 'number'), f('area_in2', 'Area (in²)', 'number'), f('ix_in4', 'Ix (in⁴)', 'number'), f('iz_in4', 'Iz (in⁴)', 'number'), f('sectionX_in3', 'Sx (in³)', 'number'), f('sectionZ_in3', 'Sz (in³)', 'number'), f('modulus_ksi', 'E (ksi)', 'number'), f('normalStress_psi', 'Normal Stress (psi)', 'number'), ...position, f('tilt_deg', 'Slope (deg)', 'number'), f('mountingAngle_deg', 'Beta (deg)', 'number'), f('mountSide', 'Mount Side', 'enum', ['front', 'back', 'left', 'right']), f('autoAlign', 'Auto-Align', 'enum', ['Yes', 'No'])],
  insulators: [f('name', 'Insulator Label'), f('type', 'Kind'), prop, f('structureAttach', 'Structure Attach'), f('tipLabel', 'Tip Label'), f('length_ft', 'Length / Projection (ft)', 'number'), f('weight_lb', 'Weight (lb)', 'number'), f('windArea_ft2', 'Wind Area (ft²)', 'number'), f('capacity_lb', 'Capacity (lb)', 'number'), f('upliftLimit', 'Uplift Limit'), ...position],
  guys: [f('name', 'Guy Label'), prop, f('guyWireSize', 'Guy Wire', 'enum', guyWireSizes()), f('anchorRodSize', 'Anchor Rod', 'enum', ANCHOR_ROD_SIZES), f('structureAttach', 'Attach Joint'), f('anchorType', 'Anchor Type'), f('anchorX_ft', 'Anchor X (ft)', 'number'), f('anchorZ_ft', 'Anchor Y (ft)', 'number'), f('anchorY_ft', 'Anchor Z (ft)', 'number'), f('leadLength_ft', 'Lead (ft)', 'number'), f('installedTensionPercent', 'Installed Tension (% Ult.)', 'number'), f('guyRbs_lb', 'Ultimate Tension (lb)', 'number'), f('guyDiameter_in', 'Diameter (in)', 'number'), f('guyWeight_lb_per_ft', 'Unit Weight (lb/ft)', 'number'), f('modulus_ksi', 'E (ksi)', 'number'), f('thermalCoefficient', 'Thermal Coef.', 'number'), ...position],
  equipment: [f('name', 'Equipment Label'), prop, f('structureAttach', 'Attach Joint'), f('weight_lb', 'Weight (lb)', 'number'), f('windArea_ft2', 'Wind Area (ft²)', 'number'), f('iceArea_ft2', 'Ice Area (ft²)', 'number'), f('shape', 'Shape'), f('diameter_ft', 'Diameter (ft)', 'number'), f('height_ft', 'Height (ft)', 'number'), f('dragCoefficient', 'Drag Coef.', 'number'), f('verticalOffset_ft', 'Offset (ft)', 'number'), ...position],
  spans: [f('label', 'Span Label'), f('phase', 'Phase'), { ...f('fromPoleId', 'From Pole'), readonly: true }, { ...f('toPoleId', 'To Pole'), readonly: true }, { ...f('fromRef', 'From Pin'), readonly: true }, { ...f('toRef', 'To Pin'), readonly: true }, f('size', 'Wire Code'), f('tension_lb', 'Tension (lb)', 'number'), f('sag_ft', 'Sag (ft)', 'number'), f('clearanceMargin_ft', 'Clearance Margin (ft)', 'number')],
  joints: [f('name', 'Joint / Vang Label'), ...position, { ...f('globalZ_ft', 'Global Z (ft)', 'number'), readonly: true }, f('holeDiameter_in', 'Hole Diameter (in)', 'number'), f('holeAzimuth_deg', 'Hole Azimuth (deg)', 'number'), f('tipLabel', 'Tip Label'), f('relativeTo', 'Relative To')],
};
/** Provenance/internal pole state, not engineering attributes. */
const POLE_METADATA_KEYS = new Set(['id', 'sourceGpsLat', 'sourceGpsLng', 'sourceCrs', 'elevationSource', 'elevationDatum', 'elevationUpdatedAt', 'locationStatus', 'locationSource', 'poleTableSource', 'compassVisible']);
export interface AttributeRow { id: string; poleId?: string; attachmentId?: string; tab: Tab; values: Record<string, string | number | undefined> }
export function attachmentTab(a: Attachment): Tab {
  if (a.kind === 'crossarm') return 'crossarms';
  if (a.kind === 'insulator') return 'insulators';
  if (a.kind === 'guy') return 'guys';
  if (['bolt', 'ringbolt', 'poletag'].includes(a.kind)) return 'joints';
  return 'equipment';
}
export function attributeRows(poles: PoleState[], spans: Span[]): AttributeRow[] {
  const scalar = (value: object): AttributeRow['values'] => Object.fromEntries(Object.entries(value).filter(([, v]) => typeof v === 'string' || typeof v === 'number'));
  const poleScalar = (p: PoleState) => Object.fromEntries(Object.entries(scalar(p)).filter(([k]) => !POLE_METADATA_KEYS.has(k)));
  return [...poles.map(dedupePoleAttributes).flatMap(p => [{ id: p.id, poleId: p.id, tab: 'poles' as Tab, values: { ...p.attributes, ...poleScalar(p), species: p.type === 'wood' ? p.species : undefined } }, ...p.attachments.map(a => ({ id: `${p.id}/${a.id}`, poleId: p.id, attachmentId: a.id, tab: attachmentTab(a), values: { ...a.props, name: a.name, kind: a.kind, rotation_deg: a.rotation_deg, tilt_deg: a.tilt_deg, mountingAngle_deg: a.mountingAngle_deg, heightFromTop: a.heightFromTop, globalZ_ft: p.groundElevation_ft == null ? undefined : p.groundElevation_ft + aboveGroundHeight(p) - a.heightFromTop, autoAlign: Number(a.props._manualRotation) || String(a.props.autoAlignWithConductors ?? 1) === '0' ? 'No' : 'Yes' } }))]), ...spans.map(s => ({ id: s.id, tab: 'spans' as Tab, values: scalar(s) }))];
}
const mappings: Record<string, string[]> = {
  size_ft: ['Length (ft)'], depth_in: ['Depth (in)'], thickness_in: ['Width (in)'], weight_lb: ['Weight (lbs)', 'Weight (Ibs)'], area_in2: ['Cross Section Area (in^2)', 'Metallic Area (in^2)', 'Area (in^2)'], ix_in4: ['X Inertia (in^4)'], iz_in4: ['Z Inertia (in^4)'], sectionX_in3: ['X Section Modulus (in^3)'], sectionZ_in3: ['Z Section Modulus (in^3)'], modulus_ksi: ['Modulus of Elasticity (ksi)'], normalStress_psi: ['Design Normal Stress (psi)'], mor_ksi: ['Design Stress MOR (ksi)'], density_lb_ft3: ['Weight Density (Ibs/ft^3)'], windArea_ft2: ['Wind Area (ft^2)'], iceArea_ft2: ['Ice Area (ft^2)'], length_ft: ['Length (ft)', 'Projection (ft)', 'Horz. Projection (ft)'], capacity_lb: ['Tension Capacity (Ibs)', 'Tension Capacity (lbs)', 'Cantilever Capacity (Ibs)', 'Holding Capacity (lbs)'], guyDiameter_in: ['Diameter (in)'], guyRbs_lb: ['Ultimate Tension Capacity (kips)', 'Ultimate Tension (kips)'], guyWeight_lb_per_ft: ['Weight (lbs/ft)', 'Weight (Ibs/ft)', 'Unit Weight (Ibs/ft)'], thermalCoefficient: ['Thermal Expansion Coef. (1/deg F)', 'Thermal Expansion Coeff (/deg F)'], diameter_ft: ['Diameter (ft)'], height_ft: ['Height (ft)'], shape: ['Shape', 'Shape or EIA Antenna Type'], verticalOffset_ft: ['Vertical Offset (ft)'], dragCoefficient: ['Drag Coef.', 'Default Drag Coef.'], ultimateLoad_kips: ['Ultimate Load (kips)'],
};
export function libraryPatch(e: CatalogEntry): Record<string, string | number> {
  const out: Record<string, string | number> = { propertySet: e.label, stockNumber: e.stock, librarySheet: e.sheet, librarySource: e.source, libraryValues: JSON.stringify(e.values) };
  for (const [key, headers] of Object.entries(mappings)) { const v = valueOf(e, ...headers); if (v != null) out[key] = v; }
  if (e.category === 'guys' && typeof out.guyRbs_lb === 'number') out.guyRbs_lb *= 1000;
  const psi = valueOf(e, 'Modulus of Elasticity (psi)');
  if (typeof psi === 'number') out.modulus_ksi = psi / 1000;
  if (e.category !== 'crossarms') delete out.size_ft;
  if (e.category !== 'poles' && e.category !== 'equipment') delete out.height_ft;
  if (e.category === 'poles') {
    for (const [key, headers] of Object.entries({ height_ft: ['Length (ft)'], poleClass: ['Pole Class'], species: ['Pole Species'], topCircumference_in: ['Tip Circum (in)'], circumference6ftFromButt_in: ['Circum At Dist. From Butt (in)'], groundEmbed_ft: ['Default Embedded Length (ft)'] })) { const v = valueOf(e, ...headers); if (v != null) out[key] = v; }
    if (out.poleClass != null) out.poleClass = String(out.poleClass);
    // Library species read "SP - Pine, Southern"; the design stores the species code.
    if (typeof out.species === 'string') out.species = out.species.split(' - ')[0].trim();
  }
  return out;
}
const poleKeys = new Set(['type', 'height_ft', 'poleClass', 'species', 'groundEmbed_ft', 'layoutX_ft', 'layoutZ_ft', 'groundElevation_ft', 'gpsLat', 'gpsLng', 'headingDeg', 'topCircumference_in', 'circumference6ftFromButt_in']);
const attachmentKeys = new Set(['name', 'heightFromTop', 'rotation_deg', 'tilt_deg', 'mountingAngle_deg']);
export function updateAttributes(poles: PoleState[], spans: Span[], rows: AttributeRow[], basePatch: Record<string, string | number>, catalog: CatalogEntry[]) {
  let nextPoles = poles; let nextSpans = spans;
  for (const row of rows) {
    let patch = { ...basePatch };
    let applied = { ...patch };
    const selection = patch.propertySet ?? patch.stockNumber;
    if (selection && row.tab !== 'spans' && row.tab !== 'joints') {
      const category = row.tab as Category;
      const entry = findEntry(catalog, category, String(selection));
      applied = { ...(entry ? libraryPatch(entry) : {}), ...patch, ...(entry ? { propertySet: entry.label } : { librarySource: '', libraryValues: '', librarySheet: '' }) };
      // A pole property set also selects its species' material set unless one was chosen explicitly.
      if (entry && row.tab === 'poles' && !patch.materialPropertySet && typeof applied.species === 'string') {
        const code = applied.species.toLowerCase();
        const materials = catalog.filter(m => m.category === 'materials' && m.label.toLowerCase().startsWith(`${code}-`));
        if (materials.length === 1) { patch = { ...patch, materialPropertySet: materials[0].label }; applied.materialPropertySet = materials[0].label; }
        if (/wood pole/i.test(entry.sheet) && patch.type == null) applied.type = 'wood';
      }
    }
    if (row.tab === 'poles' && applied.poleClass != null && String(applied.poleClass).trim()) {
      const cls = String(applied.poleClass).trim().replace(/^class\s*/i, '');
      applied.poleClass = `Class ${cls.toUpperCase()}`;
    }
    if (patch.materialPropertySet) { const entry = findEntry(catalog, 'materials', String(patch.materialPropertySet)); if (entry) { const values = libraryPatch(entry); for (const key of ['propertySet', 'stockNumber', 'librarySource', 'librarySheet', 'libraryValues']) delete values[key]; applied = { ...values, ...applied, materialLibrarySource: entry.source, materialLibraryValues: JSON.stringify(entry.values) }; } }
    for (const [key, v] of Object.entries(applied)) {
      if (typeof v !== 'number') continue;
      if (!Number.isFinite(v)) throw new Error(`${key}: enter a finite number.`);
      if (['height_ft', 'size_ft', 'depth_in', 'thickness_in'].includes(key) && v <= 0) throw new Error('Dimensions must be greater than zero.');
      if (['sag_ft', 'tension_lb', 'groundEmbed_ft', 'clearanceMargin_ft', 'weight_lb'].includes(key) && v < 0) throw new Error(`${key} cannot be negative.`);
    }
    if (row.tab === 'spans') {
      nextSpans = nextSpans.map(s => s.id === row.id ? { ...s, ...applied, ...(applied.sag_ft != null || applied.tension_lb != null ? { sagAuto: false, _manualEdit: true } : {}) } : s);
    } else if (row.tab === 'poles') {
      if (typeof applied.label === 'string') nextPoles = renamePole(nextPoles, row.id, applied.label);
      nextPoles = nextPoles.map(p => {
        if (p.id !== row.id) return p;
        if (applied.groundEmbed_ft != null && Number(applied.groundEmbed_ft) > Number(applied.height_ft ?? p.height_ft) - 5) throw new Error('Embedment must leave at least 5 ft above ground.');
        if (applied.species != null && (applied.type ?? p.type) !== 'wood') delete applied.species;
        const direct: Partial<PoleState> = {}; const attributes = { ...p.attributes };
        for (const [key, v] of Object.entries(applied)) { if (poleKeys.has(key)) (direct as Record<string, unknown>)[key] = v; else if (key !== 'label') attributes[key] = v; }
        if ((direct.type ?? p.type) !== 'wood') delete attributes.species;
        return applyPolePropertyPatch(p, { ...direct, attributes });
      });
    } else {
      nextPoles = nextPoles.map(p => p.id !== row.poleId ? p : { ...p, attachments: p.attachments.map(a => {
        if (a.id !== row.attachmentId) return a;
        if (applied.heightFromTop != null && (Number(applied.heightFromTop) < 0 || Number(applied.heightFromTop) > aboveGroundHeight(p) - 0.5)) throw new Error('Attachment must remain above the 0.5 ft ground margin.');
        const next = { ...a, props: { ...a.props } };
        for (const [key, v] of Object.entries(applied)) { if (attachmentKeys.has(key)) (next as unknown as Record<string, unknown>)[key] = v; else next.props[key] = key === 'autoAlign' ? (v === 'Yes' ? 1 : 0) : v; }
        if (a.kind === 'guy') next.props = applyGuyPatch(a.props, Object.fromEntries(Object.entries(applied).filter(([k]) => !attachmentKeys.has(k))));
        if (a.kind === 'crossarm') {
          if ('autoAlign' in applied) {
            next.props.autoAlignWithConductors = applied.autoAlign === 'Yes' ? 1 : 0;
            next.props._manualRotation = applied.autoAlign === 'Yes' ? 0 : 1;
          } else if ('rotation_deg' in applied || 'mountSide' in applied) {
            next.props.autoAlignWithConductors = 0;
            next.props._manualRotation = 1;
          }
        }
        return next;
      }) });
    }
  }
  return { poles: nextPoles, spans: nextSpans };
}