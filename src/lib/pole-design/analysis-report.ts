// Shared structure/line report data. Unknown engineering inputs fail validation,
// with null usage and an explicit reason; ratings and anchor geometry are never invented.
import { hangingIssues, hangingLoad, hangingProps, resolveHangingMount } from './hanging-cable';
import * as THREE from 'three';
import { aboveGroundHeight, type Attachment, type PoleState, type Span } from '@/components/pole-designer/types';
import { getConductorSpec } from '@/lib/conductors';
import { effectiveAttachments, resolveEndpointLocal } from '@/lib/exporters/scene-geometry';
import { resolveCrossarmFrame, crossarmSlotCount } from '@/lib/pole-assembly/mount-geometry';
import type { Severity } from '@/components/pole-designer/nesc';
import { designPole, type StructuralDesign, type StructuralOptions } from './structural';
import { loadCriteria } from './load-criteria';
import { usageVerdict } from './verdict';
import { crossarmSection } from './crossarm-section';
import { guyGeometry, guyDescription } from '@/lib/pole-assembly/guy-anchor';
export { guyGeometry } from '@/lib/pole-assembly/guy-anchor';

export interface ComponentUsage {
  id: string; label: string; group: 'Pole' | 'Crossarm' | 'Insulator' | 'Guy' | 'Equipment'; type: string;
  usage_pct: number | null; loadCase: string; heightAgl_ft: number | null; weight_lb: number | null;
  status: Severity; note?: string; demand_lb?: number | null; capacity_lb?: number | null;
  lead_ft?: number | null; slope_deg?: number | null; horizontal_lb?: number | null; safetyFactor?: number | null;
  verticalMoment_lbft?: number | null; transverseMoment_lbft?: number | null; stress_psi?: number | null;
  allowable_psi?: number | null; dimensions?: string; circuits?: number;
}
export interface FoundationRow { loadCase: string; element: string; axial_kips: number; shear_kips: number; resultant_kips: number; moment_ftk: number }
export interface CableRow { spanId: string; loadCase: string; label: string; height_ft: number; cable: string; diameter_in: number | null; span_ft: number; tension_lb: number; vertical_lb: number | null; transverse_lb: number | null; longitudinal_lb: number | null; resultant_lb: number | null; usage_pct: number | null; status: 'pass' | 'fail'; note?: string }
export interface StructureAnalysis { design: StructuralDesign; components: ComponentUsage[]; maxByGroup: ComponentUsage[]; foundation: FoundationRow[]; cables: CableRow[]; overall: Severity }
export const numberValue = (v: unknown): number | null => {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v); return Number.isFinite(n) ? n : null;
};
const positive = (v: unknown) => { const n = numberValue(v); return n !== null && n > 0 ? n : null; };
const CAP_KEYS = ['ratedLoad_lb', 'capacity_lb', 'ultimateLoad_lb', 'transCapacity_lb', 'guyRbs_lb', 'rbs_lb', 'breakingStrength_lb', 'mechanicalRating_lb'];
export function ratedCapacity(a: Attachment): number | null {
  for (const k of CAP_KEYS) { const v = positive(a.props[k]); if (v !== null) return v; }
  const kips = positive(a.props.ultimateLoad_kips);
  if (kips !== null) return kips * 1000;
  if (a.kind !== 'insulator') return null;
  // Only entered ratings: generic drawing defaults are not certified capacities.
  const cantilever = positive(a.props.cantilever_lb);
  if (cantilever !== null) return cantilever;
  const mechanical = positive(a.props.mechanicalRating_kN);
  if (mechanical !== null) return mechanical * (1000 / 4.4482216152605);
  const basis = String(a.props.strengthBasis ?? '').toLowerCase();
  if (!/cantilever|resultant|mechanical/.test(basis) || /tensile|compression/.test(basis)) return null;
  const kn = positive(a.props.strength_kN) ?? positive(a.props.mechanicalStrength_kN);
  return kn === null ? null : kn * (1000 / 4.4482216152605);
}

/** Slot links must be unique and explicit; never divide or duplicate loads among ambiguous supports. */
function wireSupports(ref: string, atts: Attachment[]) {
  const [kind, id, slotText] = ref.split(':');
  const att = atts.find(a => a.id === id);
  const arm = att?.kind === 'crossarm' ? att : atts.find(a => a.kind === 'crossarm' && a.id === att?.props.crossarmId);
  const slot = slotText === undefined || slotText.trim() === '' ? NaN : Number(slotText);
  const slotValid = !!arm && Number.isInteger(slot) && slot >= 0 && slot < crossarmSlotCount(arm);
  const matches = kind === 'arm' && arm ? atts.filter(a => a.kind === 'insulator' && a.props.crossarmId === arm.id && numberValue(a.props.slot) === slot) : [];
  return { att, arm, supports: matches, reason: kind === 'arm' && (!slotValid || matches.length > 1)
    ? !slotValid ? 'Input validation failed: crossarm slot is invalid.' : 'Input validation failed: multiple insulators occupy the connected crossarm slot; resolve the support association.' : null };
}

export function analyzeStructure(pole: PoleState, spans: Span[], opts: StructuralOptions): StructureAnalysis {
  const design = designPole(pole, spans, opts), above = design.geometry.above_ft;
  const analyzedPole = { ...pole, height_ft: design.geometry.effective_ft, groundEmbed_ft: design.geometry.embed_ft };
  const atts = effectiveAttachments(analyzedPole, opts.poles ?? [pole], spans);
  const wires = spans.filter(s => s.fromPoleId === pole.id || s.toPoleId === pole.id);
  const byId = new Map((opts.poles ?? []).map(p => [p.id, p]));
  const criteria = loadCriteria({ ...opts, aboveGround_ft: above });
  const cables: CableRow[] = [];
  const loads = new Map<string, THREE.Vector3>();
  const bends = new Map<string, { leftV: number; rightV: number; leftT: number; rightT: number; count: number }>();
  const invalid = new Map<string, string>();
  const invalidate = (a: Attachment | undefined, c: string, reason: string) => { if (a) invalid.set(`${c}|${a.id}`, reason); };
  for (const c of criteria) for (const s of wires) {
    const ref = s.fromPoleId === pole.id ? s.fromRef : s.toRef;
    const { att, arm, supports, reason } = wireSupports(ref, atts);
    const point = resolveEndpointLocal(ref, atts, above, pole.type, analyzedPole);
    const other = byId.get(s.fromPoleId === pole.id ? s.toPoleId : s.fromPoleId);
    const dx = other ? other.layoutX_ft - pole.layoutX_ft : 0, dz = other ? (other.layoutZ_ft ?? 0) - (pole.layoutZ_ft ?? 0) : 0;
    const length = Math.hypot(dx, dz);
    const spec = getConductorSpec(s.size);
    const valid = !reason && !!spec && !!point && length > 0 && Number.isFinite(s.span_ft) && s.span_ft > 0 && Number.isFinite(s.tension_lb) && s.tension_lb >= 0;
    const half = s.span_ft / 2, ice = c.weather.ice_in / 12;
    const diameter = spec ? spec.diameter_in / 12 : 0;
    const vertical = valid && spec ? c.vertical * (spec.weight_lb_per_ft + 57 * Math.PI * ((diameter / 2 + ice) ** 2 - (diameter / 2) ** 2)) * half : null;
    const transverse = valid ? c.wind * (c.weather.wind_psf * (diameter + 2 * ice) + (c.weather.wind_psf > 0 ? c.weather.kConstant_lbft : 0)) * half : null;
    const tension = s.tension_lb * c.tension;
    const resultant = vertical === null || transverse === null ? null : Math.hypot(tension, vertical, transverse);
    const usage = resultant !== null && spec && spec.ratedStrength_lb > 0 ? 100 * resultant / spec.ratedStrength_lb : null;
    const note = valid ? undefined : reason ?? 'Input validation failed: conductor specification, span length, attachment or neighbour geometry missing.';
    cables.push({ spanId: s.id, loadCase: c.label, label: s.label || s.id, height_ft: point?.y ?? Math.max(0, above - (att?.heightFromTop ?? 0)), cable: s.size, diameter_in: spec?.diameter_in ?? null, span_ft: s.span_ft, tension_lb: tension, vertical_lb: vertical, transverse_lb: transverse, longitudinal_lb: valid ? tension : null, resultant_lb: resultant, usage_pct: usage, status: usageVerdict(usage), note });
    if (!valid || vertical === null || transverse === null || !point) { invalidate(att, c.label, note ?? 'Missing inputs'); invalidate(arm, c.label, note ?? 'Missing inputs'); for (const support of supports) invalidate(support, c.label, note ?? 'Missing inputs'); continue; }
    // Each wire pulls toward its far pole. Wind is normal to this span; NA± supplies its sign.
    const sign = c.windDir === -1 ? -1 : 1;
    const world = new THREE.Vector3(tension * dx / length - sign * transverse * dz / length, -vertical, tension * dz / length + sign * transverse * dx / length);
    if (att) { const key = `${c.label}|${att.id}`; const prev = loads.get(key) ?? new THREE.Vector3(); loads.set(key, prev.add(world)); }
    for (const support of supports) { const key = `${c.label}|${support.id}`; const prev = loads.get(key) ?? new THREE.Vector3(); loads.set(key, prev.add(world)); }
    if (arm && !c.insulatorsOnly) {
      if (positive(arm.props.size_ft) === null) { invalidate(arm, c.label, 'Add crossarm length'); continue; }
      const frame = resolveCrossarmFrame(arm, above, pole.type, analyzedPole);
      const offset = point.clone().sub(frame.center).dot(frame.axis);
      const yaw = -(pole.headingDeg ?? 0) * Math.PI / 180;
      const local = world.clone().applyAxisAngle(new THREE.Vector3(0, 1, 0), -yaw);
      const key = `${c.label}|${arm.id}`, b = bends.get(key) ?? { leftV: 0, rightV: 0, leftT: 0, rightT: 0, count: 0 };
      // Independent cantilever branches: opposite ends do not cancel support bending demand.
      const v = Math.abs(local.dot(frame.up) * offset), t = Math.abs(local.dot(frame.normal) * offset);
      if (offset < 0) { b.leftV += v; b.leftT += t; } else { b.rightV += v; b.rightT += t; }
      b.count++; bends.set(key, b);
    }
  }
  for (const c of criteria) for (const raw of pole.hangingCables ?? []) {
    const hc = resolveHangingMount(raw, atts);
    const p = hangingProps(hc), l = hangingLoad(hc, above, c.weather, c);
    const why = hangingIssues(hc, above);
    if (hc.mountRef) {
      const { reason } = wireSupports(hc.mountRef, atts);
      if (reason) why.push(reason);
      if (!resolveEndpointLocal(hc.mountRef, atts, above, pole.type, analyzedPole)) why.push('hanging cable mounting geometry missing');
    }
    const resultant = l && !why.length ? Math.hypot(l.tension_lb, l.vertical_lb, l.wind_lb) : null;
    const usage = resultant !== null && p?.rated ? 100 * resultant / p.rated : null;
    if (hc.mountRef) {
      const { att, arm, supports, reason } = wireSupports(hc.mountRef, atts);
      const point = resolveEndpointLocal(hc.mountRef, atts, above, pole.type, analyzedPole);
      if (!l || why.length || reason || !point || !Number.isFinite(l.ux) || !Number.isFinite(l.uz)) {
        const note = reason ?? `Input validation failed: ${why.join(', ') || 'hanging cable mounting geometry or direction missing'}.`;
        invalidate(att, c.label, note); invalidate(arm, c.label, note);
        for (const support of supports) invalidate(support, c.label, note);
      } else {
        const sign = c.windDir === -1 ? -1 : 1;
        const world = new THREE.Vector3(l.tension_lb * l.ux - sign * l.wind_lb * l.uz, -l.vertical_lb, l.tension_lb * l.uz + sign * l.wind_lb * l.ux);
        for (const target of [...(att ? [att] : []), ...supports]) {
          const key = `${c.label}|${target.id}`;
          loads.set(key, (loads.get(key) ?? new THREE.Vector3()).add(world));
        }
        if (arm && !c.insulatorsOnly) {
          if (positive(arm.props.size_ft) === null) invalidate(arm, c.label, 'Add crossarm length');
          else {
            const frame = resolveCrossarmFrame(arm, above, pole.type, analyzedPole);
            const offset = point.clone().sub(frame.center).dot(frame.axis);
            const local = world.clone().applyAxisAngle(new THREE.Vector3(0, 1, 0), (pole.headingDeg ?? 0) * Math.PI / 180);
            const key = `${c.label}|${arm.id}`, b = bends.get(key) ?? { leftV: 0, rightV: 0, leftT: 0, rightT: 0, count: 0 };
            const v = Math.abs(local.dot(frame.up) * offset), t = Math.abs(local.dot(frame.normal) * offset);
            if (offset < 0) { b.leftV += v; b.leftT += t; } else { b.rightV += v; b.rightT += t; }
            b.count++; bends.set(key, b);
          }
        }
      }
    }
    cables.push({ spanId: hc.id, loadCase: c.label, label: `${hc.label || hc.id} (${hc.mode === 'drop' ? 'hanging drop' : 'hanging to remote support'})`, height_ft: Math.max(0, above - (hc.heightFromTop_ft ?? 0)), cable: p?.source ?? hc.size, diameter_in: p?.diameter_in ?? null, span_ft: hc.distance_ft, tension_lb: l?.tension_lb ?? 0, vertical_lb: l?.vertical_lb ?? null, transverse_lb: l?.wind_lb ?? null, longitudinal_lb: l?.tension_lb ?? null, resultant_lb: resultant, usage_pct: usage, status: usageVerdict(usage), note: why.length ? `Input validation failed: ${why.join(', ')}.` : !p?.rated ? 'Input validation failed: cable rated strength missing.' : undefined });
  }
  const gov = design.cases.filter(c => !c.insulatorsOnly).reduce<typeof design.cases[number] | undefined>((a, b) => !a || (b.utilization_pct ?? -1) > (a.utilization_pct ?? -1) ? b : a, undefined);
  const poleUsage = design.missing.length ? null : gov?.utilization_pct ?? null;
  const components: ComponentUsage[] = [{ id: pole.id, label: pole.label, group: 'Pole', type: `${pole.type} pole`, usage_pct: poleUsage, loadCase: gov?.label ?? '—', heightAgl_ft: above, weight_lb: null, status: usageVerdict(poleUsage), note: poleUsage === null ? `Input validation failed: ${design.missing.join('; ') || 'pole capacity'}` : undefined }];
  for (const a of atts) {
    const group = a.kind === 'crossarm' ? 'Crossarm' : a.kind === 'insulator' ? 'Insulator' : a.kind === 'guy' ? 'Guy' : ['transformer', 'regulator', 'arrester', 'fuse', 'streetlight', 'riser'].includes(a.kind) ? 'Equipment' : null;
    if (!group) continue;
    const h = Math.max(0, above - a.heightFromTop), cap = ratedCapacity(a);
    const base: ComponentUsage = { id: a.id, label: a.name || a.id, group, type: String(a.props.insulatorType ?? a.props.type ?? a.kind), usage_pct: null, loadCase: '—', heightAgl_ft: h, weight_lb: numberValue(a.props.weight_lb), status: 'fail', capacity_lb: cap, ...(group === 'Guy' ? { dimensions: guyDescription(a.props), type: guyDescription(a.props) } : {}) };
    const results: ComponentUsage[] = [];
    for (const c of design.cases.filter(c => !c.insulatorsOnly || group === 'Insulator')) {
      const key = `${c.label}|${a.id}`;
      if (group === 'Guy') {
        const gg = guyGeometry(pole, a, h);
        if (!cap || !gg.lead || gg.ux === null || gg.uz === null || gg.rise <= 0 || h <= 0 || design.missing.length) { results.push({ ...base, loadCase: c.label, lead_ft: gg.lead, slope_deg: gg.slope, note: 'Input validation failed: guy rating, anchor direction/lead, attachment height or pole loads missing.' }); continue; }
        const horizontal = Math.max(0, (c.momentX_lbft * gg.ux + c.momentZ_lbft * gg.uz) / h);
        const tension = horizontal * Math.hypot(gg.lead, gg.rise) / gg.lead;
        const allowed = cap * c.strength.guy, usage = 100 * tension / allowed;
        results.push({ ...base, usage_pct: usage, status: usageVerdict(usage), loadCase: c.label, demand_lb: tension, horizontal_lb: horizontal, lead_ft: gg.lead, slope_deg: gg.slope, safetyFactor: tension > 0 ? allowed / tension : null, note: 'Conservative independent directional demand; no equal sharing or pole relief. Anchor soil/holding capacity and pretension are not evaluated.' });
      } else if (group === 'Crossarm') {
        const b = bends.get(key), section = crossarmSection(a.props), { sx, sz } = section, fb = positive(a.props.normalStress_psi);
        const missing = [!b ? 'no validated connected conductor demand (not an overload conclusion)' : null, !sx ? 'Sx missing or invalid; supply section modulus or explicit solid-wood section dimensions' : null, !sz ? 'Sz missing or invalid; supply section modulus or explicit solid-wood section dimensions' : null, !fb ? 'allowable fiber stress (psi) missing or invalid; obtain the exact material/part rating' : null].filter(Boolean);
        if (!b || !sx || !sz || !fb || invalid.has(key)) { results.push({ ...base, loadCase: c.label, note: invalid.get(key) ?? `Input validation failed: ${missing.join('; ')}.` }); continue; }
        const stress = Math.max(12 * b.leftV / sx + 12 * b.leftT / sz, 12 * b.rightV / sx + 12 * b.rightT / sz);
        const allowed = fb * c.strength.arm, usage = 100 * stress / allowed;
        results.push({ ...base, usage_pct: usage, status: usageVerdict(usage), loadCase: c.label, verticalMoment_lbft: Math.max(b.leftV, b.rightV), transverseMoment_lbft: Math.max(b.leftT, b.rightT), stress_psi: stress, allowable_psi: allowed, dimensions: `${a.props.size_ft} ft × ${a.props.thickness_in ?? '—'} × ${a.props.depth_in ?? '—'} in`, circuits: b.count, note: `${section.xDerived || section.zDerived ? 'Section moduli calculated from entered solid rectangular wood dimensions (Sx = width × depth² / 6; Sz = depth × width² / 6). ' : ''}Two independent cantilever branches; combined bending only. Bolt, shear and torsion capacity are not evaluated.` });
      } else {
        const load = loads.get(key);
        const sf = group === 'Insulator' ? c.strength.insulator : c.strength.hardware;
        const usage = load && cap && !invalid.has(key) ? 100 * load.length() / (cap * sf) : null;
        const missing = [!load ? 'no validated connected conductor demand (not an overload conclusion)' : null, !cap ? 'entered mechanical rating missing or unsupported rating basis; generic type defaults are not a verified capacity' : null].filter(Boolean);
        const cantilever = group === 'Insulator' && (positive(a.props.cantilever_lb) !== null || /cantilever/i.test(String(a.props.strengthBasis ?? '')));
        results.push({ ...base, usage_pct: usage, status: usageVerdict(usage), loadCase: c.label, demand_lb: load?.length() ?? null, note: usage === null ? invalid.get(key) ?? `Input validation failed: ${missing.join('; ')}.` : cantilever ? 'Conservative resultant-demand screening against entered cantilever rating. Axial capacity and combined-load interaction are not verified; not complete insulator certification.' : 'Resultant demand compared with entered mechanical rating; rating direction must match the modeled service.' });
      }
    }
    // Validation failures govern even when another case has a numeric usage.
    results.sort((a, b) => Number(b.usage_pct === null) - Number(a.usage_pct === null) || (b.usage_pct ?? 0) - (a.usage_pct ?? 0));
    components.push(results[0] ?? { ...base, note: 'No applicable load case' });
  }
  const maxByGroup = (['Pole', 'Guy', 'Insulator', 'Crossarm', 'Equipment'] as const).flatMap(gr => {
    const list = components.filter(c => c.group === gr).sort((a, b) => Number(b.status === 'fail') - Number(a.status === 'fail') || Number(b.usage_pct === null) - Number(a.usage_pct === null) || (b.usage_pct ?? 0) - (a.usage_pct ?? 0));
    return list[0] ? [list[0]] : [];
  });
  const foundation = design.cases.filter(c => !c.insulatorsOnly).map(c => {
    const axial = c.vertical_lb * c.factors.vertical / 1000;
    const shear = Math.hypot(c.factors.wind * (c.windPole_lb + c.windWires_lb + c.windEquip_lb), c.tension_lb) / 1000;
    return { loadCase: c.label, element: `${pole.label}:ground`, axial_kips: axial, shear_kips: shear, resultant_kips: Math.hypot(axial, shear), moment_ftk: c.factoredMoment_lbft / 1000 };
  });
  const overall = components.some(c => c.status !== 'pass') || design.checks.some(c => c.status !== 'pass') || cables.some(c => c.status !== 'pass') || design.missing.length ? 'fail' : 'pass';
  return { design, components, maxByGroup, foundation, cables, overall };
}
export function toDms(v: number | undefined, pos: string, neg: string): string {
  if (v === undefined || !Number.isFinite(v)) return '—';
  const a = Math.abs(v), d = Math.floor(a), m = Math.floor((a - d) * 60), s = ((a - d) * 60 - m) * 60;
  return `${d}°${String(m).padStart(2, '0')}'${s.toFixed(3).padStart(6, '0')}"${v >= 0 ? pos : neg}`;
}
export { aboveGroundHeight };
