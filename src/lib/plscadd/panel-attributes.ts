import { aboveGroundHeight, type Attachment, type PoleState, type Span } from '@/components/pole-designer/types';
import { equipmentEnvelope } from '@/components/pole-designer/equipment-geometry';
import { attributeRows, FIELDS, updateAttributes, type Field, type Tab } from './attributes';
import { type CatalogEntry } from './library-catalog';

export const POLE_PANEL_FIELDS: Field[] = FIELDS.poles;
export const EQUIPMENT_PANEL_FIELDS: Field[] = [...FIELDS.equipment.map(f => f.key === 'shape'
  ? { ...f, kind: 'enum' as const, options: ['Cylinder', 'Box', 'Antenna', 'Custom'] } : f),
  { key: 'stockNumber', label: 'Stock Number' }, { key: 'relativeTo', label: 'Relative To' },
  { key: 'antennaOrientation_deg', label: 'Antenna Orientation (deg)', kind: 'number' }];
const rootPole = new Set(['label', 'type', 'species', 'height_ft', 'groundEmbed_ft', 'poleClass', 'layoutX_ft', 'layoutZ_ft', 'gpsLat', 'gpsLng', 'groundElevation_ft', 'headingDeg', 'topCircumference_in', 'circumference6ftFromButt_in']);
export function panelFields(tab: Tab): Field[] {
  if (tab === 'poles') return POLE_PANEL_FIELDS;
  if (tab === 'equipment') return EQUIPMENT_PANEL_FIELDS;
  return [...FIELDS[tab], { key: 'stockNumber', label: 'Stock Number' }];
}
const rootAttachment = new Set(['name', 'heightFromTop', 'rotation_deg', 'tilt_deg', 'mountingAngle_deg']);

/** Lowest equipment extent in the unchanged mounting frame. */
export function equipmentBottomFt(pole: PoleState, a: Attachment): number {
  const offset = Number(a.props.verticalOffset_ft) || 0;
  const h = equipmentEnvelope(a)[1];
  const centered = a.kind === 'transformer';
  const half = centered ? h / 2 : h;
  const tilt = (a.tilt_deg || 0) * Math.PI / 180;
  const radius = Math.max(equipmentEnvelope(a)[0], equipmentEnvelope(a)[2]) / 2;
  const lower = centered ? -Math.abs(Math.cos(tilt)) * half : Math.min(0, Math.cos(tilt) * h);
  return aboveGroundHeight(pole) - a.heightFromTop + offset + lower - Math.abs(Math.sin(tilt)) * radius;
}

/** Apply only edited fields so opening a panel never reapplies library geometry. */
export function savePanelAttributes(poles: PoleState[], spans: Span[], poleId: string, attachmentId: string | undefined,
  draft: Record<string, string>, catalog: CatalogEntry[]) {
  const id = attachmentId ? `${poleId}/${attachmentId}` : poleId;
  const row = attributeRows(poles, spans).find(r => r.id === id);
  if (!row) throw new Error('The selected feature is no longer available.');
  const fields = panelFields(row.tab);
  const patch: Record<string, string | number> = {};
  const cleared: string[] = [];
  for (const [key, raw] of Object.entries(draft)) {
    const field = fields.find(f => f.key === key);
    if (field?.readonly) continue;
    if (!raw.trim()) {
      if ((attachmentId ? rootAttachment : rootPole).has(key)) throw new Error(`${field?.label ?? key} cannot be empty.`);
      cleared.push(key); continue;
    }
    const value = field?.kind === 'number' || (!field && typeof row.values[key] === 'number') ? Number(raw) : raw;
    if (typeof value === 'number') {
      if (!Number.isFinite(value)) throw new Error(`${field?.label ?? key}: enter a finite number.`);
      if (['diameter_ft', 'height_ft', 'topCircumference_in', 'circumference6ftFromButt_in'].includes(key) && value <= 0) throw new Error(`${field?.label ?? key} must be greater than zero.`);
      if (['weight_lb', 'windArea_ft2', 'iceArea_ft2', 'dragCoefficient', 'embedPercent', 'embedConstant_ft', 'density_lb_ft3', 'modulus_ksi', 'mor_ksi', 'ultimateLoad_kips', 'topCut_ft', 'bottomCut_ft'].includes(key) && value < 0) throw new Error(`${field?.label ?? key} cannot be negative.`);
    }
    patch[key] = value;
  }
  const next = updateAttributes(poles, spans, [row], patch, catalog);
  next.poles = next.poles.map(p => {
    if (p.id !== poleId) return p;
    if (!attachmentId) {
      const attributes = { ...p.attributes };
      cleared.forEach(key => delete attributes[key]);
      if (p.type !== 'wood') delete attributes.species;
      if (('height_ft' in patch || 'groundEmbed_ft' in patch) && aboveGroundHeight(p) < 5) throw new Error('Embedment must leave at least 5 ft above ground.');
      return { ...p, attributes };
    }
    return { ...p, attachments: p.attachments.map(a => {
      if (a.id !== attachmentId) return a;
      const props = { ...a.props }; cleared.forEach(key => delete props[key]);
      const equipment = { ...a, props };
      if (row.tab === 'equipment' && ['heightFromTop', 'height_ft', 'diameter_ft', 'verticalOffset_ft', 'tilt_deg'].some(key => key in draft) && equipmentBottomFt(p, equipment) < 0.5) throw new Error('Equipment must remain above the 0.5 ft ground margin.');
      return equipment;
    }) };
  });
  return next;
}