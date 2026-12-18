import { describe, it, expect } from 'vitest';
import { analyzeLine, lineCsv } from '../line-analysis';
import { analyzeStructure, guyGeometry } from '../analysis-report';
import { usageVerdict } from '../verdict';
import { buildLineAnalysisPdf } from '@/lib/pdf/line-analysis-pdf';
import { buildStructureAnalysisPdf } from '@/lib/pdf/structure-analysis-pdf';
import { resolveEndpointLocal, effectiveAttachments } from '@/lib/exporters/scene-geometry';
import { resolveCrossarmFrame } from '@/lib/pole-assembly/mount-geometry';
import type { PoleState, Span, Attachment } from '@/components/pole-designer/types';
const arm: Attachment = { id: 'arm', kind: 'crossarm', name: 'Arm', heightFromTop: 4, rotation_deg: 0, tilt_deg: 0, mountingAngle_deg: 0, props: { size_ft: 8, thickness_in: 3.5, depth_in: 4.5, sectionX_in3: 11.8, sectionZ_in3: 9.2, normalStress_psi: 7400, _manualRotation: 1 } };
const pole = (id: string, x: number): PoleState => ({ id, label: id, type: 'wood', height_ft: 40, groundEmbed_ft: 6, poleClass: '4', species: 'SP', layoutX_ft: x, layoutZ_ft: 0, topCircumference_in: 21, circumference6ftFromButt_in: 33.5, attributes: { mor_ksi: 8, density_lb_ft3: 50 }, attachments: [{ ...arm, props: { ...arm.props } }] });
const wire: Span = { id: 's', fromPoleId: 'a', toPoleId: 'b', fromRef: 'arm:arm:0', toRef: 'arm:arm:0', conductorType: 'primary', size: '#4 ACSR', sag_ft: 2, tension_lb: 100, span_ft: 200, color: '' };
const opts = { district: 'light' as const, grade: 'C' as const };
describe('line analysis', () => {
  it('passes exactly 100 percent', () => { expect(usageVerdict(100)).toBe('pass'); });
  it('fails above 100 percent', () => { expect(usageVerdict(100.001)).toBe('fail'); });
  it('fails unknown usage without fabricating a capacity', () => { expect(usageVerdict(null)).toBe('fail'); expect(usageVerdict(NaN)).toBe('fail'); });
  it('fails an empty line', () => { expect(analyzeLine([], [], opts).status).toBe('fail'); });
  it('aggregates each wire once with governing factored wire load', () => {
    const r = analyzeLine([pole('a', 0), pole('b', 200)], [wire], opts);
    expect(r.spans).toHaveLength(1); expect(r.components).toHaveLength(4);
    // Light 250B: (9 psf * .257/12 ft + .05 lb/ft) * 100 ft * 1.75.
    expect(r.spans[0].transverse_lb).toBeCloseTo((9 * .257 / 12 + .05) * 100 * 1.75);
    expect(r.spans[0].vertical_lb).toBeCloseTo(.067 * 100 * 1.9);
    expect(r.spans[0].tension_lb).toBe(130);
    expect(r.spans[0].rating_lb).toBeCloseTo(2280);
    expect(r.status).toBe('pass');
  });
  it('fails the line when one wire exceeds its catalog rating', () => {
    const r = analyzeLine([pole('a', 0), pole('b', 200)], [{ ...wire, tension_lb: 3000 }], opts);
    expect(r.status).toBe('fail'); expect(r.spans[0].usage_pct).toBeGreaterThan(100);
  });
  it('fails missing endpoint data rather than balancing an unknown line', () => {
    const r = analyzeLine([pole('a', 0)], [wire], opts);
    expect(r.status).toBe('fail'); expect(r.spans[0].usage_pct).toBeNull(); expect(r.structures[0].report.components[0].usage_pct).toBeNull();
  });
  it('propagates insulator-mounted wire moments to its parent arm', () => {
    const ins: Attachment = { id: 'i', kind: 'insulator', name: 'Pin', heightFromTop: 4, rotation_deg: 0, tilt_deg: 0, mountingAngle_deg: 0, props: { mount: 'crossarm', crossarmId: 'arm', slot: 0, capacity_lb: 2500 } };
    const p = pole('a', 0); p.attachments.push(ins);
    const r = analyzeStructure(p, [{ ...wire, fromRef: 'ins:i' }], { ...opts, poles: [p, pole('b', 200)] });
    expect(r.components.find(c => c.id === 'arm')?.stress_psi).toBeGreaterThan(0);
    expect(r.components.find(c => c.id === 'i')?.usage_pct).not.toBeNull();
  });
  it('crossarm combined stress uses real lever arm and both section moduli', () => {
    const p = pole('a', 0), all = [p, pole('b', 200)], r = analyzeStructure(p, [wire], { ...opts, poles: all });
    const armResult = r.components.find(c => c.id === 'arm');
    expect(armResult?.stress_psi).toBeCloseTo(12 * (armResult?.verticalMoment_lbft ?? 0) / 11.8 + 12 * (armResult?.transverseMoment_lbft ?? 0) / 9.2);
    const atts = effectiveAttachments(p, all, [wire]); const point = resolveEndpointLocal(wire.fromRef, atts, 34, 'wood', p); const frame = resolveCrossarmFrame(atts[0], 34, 'wood', p);
    expect(Math.abs(point?.clone().sub(frame.center).dot(frame.axis) ?? 0)).toBeCloseTo(3.4);
  });
  it('accepts canonical guyRbs and resolves world anchors relative to the pole', () => {
    const p = pole('a', 100), g: Attachment = { id: 'g', kind: 'guy', name: 'Guy', heightFromTop: 4, rotation_deg: 0, tilt_deg: 0, mountingAngle_deg: 0, props: { anchorX_ft: 120, anchorZ_ft: 0, guyRbs_lb: 15400 } };
    p.attachments.push(g);
    expect(guyGeometry(p, g, 30).lead).toBe(20);
    const r = analyzeStructure(p, [], { ...opts, poles: [p] }); const guy = r.components.find(c => c.id === 'g');
    expect(guy?.capacity_lb).toBe(15400); expect(guy?.slope_deg).toBeCloseTo(Math.atan2(30, 20) * 180 / Math.PI); expect(guy?.usage_pct).not.toBeNull();
  });
  it('does not halve guy demand when a second guy is added', () => {
    const p = pole('a', 0), guy: Attachment = { id: 'g', name: 'Guy', kind: 'guy', heightFromTop: 4, rotation_deg: 0, tilt_deg: 0, mountingAngle_deg: 0, props: { leadLength_ft: 20, direction_deg: 90, guyRbs_lb: 15400 } };
    p.attachments.push(guy);
    const one = analyzeStructure(p, [], opts).components.find(c => c.id === 'g');
    p.attachments.push({ ...guy, id: 'g2' });
    const two = analyzeStructure(p, [], opts).components.find(c => c.id === 'g');
    expect(one?.demand_lb).toBeGreaterThan(0); expect(two?.demand_lb).toBeCloseTo(one?.demand_lb ?? 0);
  });
  it('keeps crossarm missing inputs null and fails validation', () => {
    const p = pole('a', 0); p.attachments[0].props = { size_ft: 8 };
    const r = analyzeLine([p, pole('b', 200)], [wire], opts);
    expect(r.crossarms[0].usage_pct).toBeNull(); expect(r.crossarms[0].status).toBe('fail'); expect(r.status).toBe('fail');
  });
  it('exports both report formats with dimensioned visuals and CSV numeric values', () => {
    const r = analyzeLine([pole('a', 0), pole('b', 200)], [wire], opts);
    expect(buildLineAnalysisPdf(r).getNumberOfPages()).toBeGreaterThanOrEqual(4);
    expect(buildStructureAnalysisPdf(pole('a', 0), [wire], { ...opts, poles: [pole('a', 0), pole('b', 200)] }).getNumberOfPages()).toBeGreaterThan(1);
    expect(lineCsv(r)).toContain('"130"');
  });
  it('scopes single-pole analysis to only the selected pole while preserving neighbor geometry', () => {
    const p1 = pole('a', 0);
    const p2 = pole('b', 200);
    p2.attachments[0] = { ...p2.attachments[0], props: { size_ft: 8 } }; // failing crossarm on neighbor pole
    const p3 = pole('c', 400);
    p3.attachments.push({ id: 'g3', kind: 'guy', name: 'Failing Guy', heightFromTop: 4, rotation_deg: 0, tilt_deg: 0, mountingAngle_deg: 0, props: { leadLength_ft: 20 } }); // missing guy RBS on unrelated pole
    const span12 = wire;
    const span23: Span = { ...wire, id: 's23', fromPoleId: 'b', toPoleId: 'c', tension_lb: 3000 }; // overloaded span between other poles
    const allPoles = [p1, p2, p3];
    const allSpans = [span12, span23];

    // Full line fails due to p2, p3, and span23
    expect(analyzeLine(allPoles, allSpans, opts).status).toBe('fail');

    // Scoped to only p1: passes, includes only p1's components and connected span12, excludes p2/p3 issues
    const scopedP1 = analyzeLine([p1], allSpans, { ...opts, poles: allPoles });
    expect(scopedP1.status).toBe('pass');
    expect(scopedP1.structures).toHaveLength(1);
    expect(scopedP1.structures[0]?.pole.id).toBe('a');
    expect(scopedP1.components.every((c) => c.poleId === 'a')).toBe(true);
    expect(scopedP1.crossarms.every((c) => c.poleId === 'a')).toBe(true);
    expect(scopedP1.guys).toHaveLength(0);
    expect(scopedP1.spans).toHaveLength(1);
    expect(scopedP1.spans[0]?.spanId).toBe('s');
    expect(scopedP1.spans[0]?.from).toBe('a');
    expect(scopedP1.spans[0]?.to).toBe('b');
    expect(scopedP1.issues).toHaveLength(0);

    // Scoped to only p2: fails only for p2 and its connected spans, without p3's guy
    const scopedP2 = analyzeLine([p2], allSpans, { ...opts, poles: allPoles });
    expect(scopedP2.status).toBe('fail');
    expect(scopedP2.components.every((c) => c.poleId === 'b')).toBe(true);
    expect(scopedP2.guys).toHaveLength(0);
    expect(scopedP2.spans.map((s) => s.spanId)).toEqual(['s', 's23']);
  });
});