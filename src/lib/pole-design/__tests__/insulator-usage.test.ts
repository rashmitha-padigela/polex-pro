import { describe, expect, it } from 'vitest';
import { analyzeStructure, ratedCapacity } from '../analysis-report';
import { analyzeLine } from '../line-analysis';
import { propsForType } from '@/components/pole-designer/insulators';
import type { Attachment, PoleState, Span } from '@/components/pole-designer/types';

const opts = { district: 'light' as const, grade: 'C' as const };
const ins = (props: Attachment['props'] = {}): Attachment => ({ id: 'i', kind: 'insulator', name: 'Pin', heightFromTop: 4, rotation_deg: 0, tilt_deg: 0, mountingAngle_deg: 0, props: { mount: 'crossarm', crossarmId: 'arm', slot: 0, ...props } });
const pole = (id: string, x: number, attachments: Attachment[]): PoleState => ({ id, label: id, type: 'wood', height_ft: 40, groundEmbed_ft: 6, poleClass: '4', species: 'SP', layoutX_ft: x, layoutZ_ft: 0, topCircumference_in: 21, circumference6ftFromButt_in: 33.5, attributes: { mor_ksi: 8, density_lb_ft3: 50 }, attachments });
const arm: Attachment = { id: 'arm', kind: 'crossarm', name: 'Arm', heightFromTop: 4, rotation_deg: 0, tilt_deg: 0, mountingAngle_deg: 0, props: { size_ft: 8, insulatorQty: 3, sectionX_in3: 11.8, sectionZ_in3: 9.2, normalStress_psi: 7400, thickness_in: 3.5, depth_in: 4.5, _manualRotation: 1 } };
const span: Span = { id: 's', fromPoleId: 'a', toPoleId: 'b', fromRef: 'arm:arm:0', toRef: 'arm:arm:0', conductorType: 'primary', size: '#4 ACSR', sag_ft: 2, tension_lb: 100, span_ft: 200, color: '' };
function run(attachments: Attachment[], wires: Span[] = [span]) {
  const a = pole('a', 0, [arm, ...attachments]), b = pole('b', 200, [arm]);
  return { a, b, result: analyzeStructure(a, wires, { ...opts, poles: [a, b] }) };
}
describe('insulator validation and connected demand', () => {
  it('recognizes entered cantilever pounds', () => { expect(ratedCapacity(ins({ cantilever_lb: 2500 }))).toBe(2500); });
  it('converts explicitly based kN ratings using standard gravity', () => { expect(ratedCapacity(ins({ strength_kN: 10, strengthBasis: 'Specified cantilever load' }))).toBeCloseTo(2248.089430997, 8); });
  it('does not certify generic drawing defaults', () => { expect(ratedCapacity(ins(propsForType('Pin Insulator')))).toBeNull(); });
  it('does not substitute tensile or compression ratings', () => { expect(ratedCapacity(ins({ tension_lb: 10000, compression_lb: 20000, strength_kN: 100, strengthBasis: 'Tensile' }))).toBeNull(); });
  it('retains entered generic capacity priority', () => { expect(ratedCapacity(ins({ capacity_lb: 900, cantilever_lb: 2500 }))).toBe(900); });
  it('assigns full slot conductor demand to a uniquely mounted insulator', () => {
    const { result } = run([ins({ capacity_lb: 2500 })]);
    const c = result.components.find(c => c.id === 'i');
    expect(c?.demand_lb).toBeCloseTo(Math.hypot(130, .067 * 100 * 1.9, (9 * .257 / 12 + .05) * 100 * 1.75));
    expect(c?.usage_pct).toBeCloseTo(100 * Math.hypot(130, .067 * 100 * 1.9, (9 * .257 / 12 + .05) * 100 * 1.75) / 2500);
    expect(c?.status).toBe('pass');
  });
  it('does not double-count directly attached insulator wires', () => {
    const slot = run([ins({ capacity_lb: 2500 })]).result.components.find(c => c.id === 'i');
    const direct = run([ins({ capacity_lb: 2500 })], [{ ...span, fromRef: 'ins:i' }]).result.components.find(c => c.id === 'i');
    expect(direct?.demand_lb).toBeCloseTo(slot?.demand_lb ?? -1);
  });
  it('propagates invalid conductor geometry to slot insulators', () => {
    const { result } = run([ins({ capacity_lb: 2500 })], [{ ...span, size: 'unknown' }]);
    expect(result.components.find(c => c.id === 'i')).toMatchObject({ status: 'fail', usage_pct: null, demand_lb: null });
  });
  it('does not assume load sharing at ambiguous slots', () => {
    const { result } = run([ins({ capacity_lb: 2500 }), { ...ins({ capacity_lb: 2500 }), id: 'i2' }]);
    for (const id of ['i', 'i2']) expect(result.components.find(c => c.id === id)).toMatchObject({ status: 'fail', usage_pct: null });
    expect(result.cables[0]?.usage_pct).toBeNull();
  });
  it('rejects an out-of-range connected slot', () => {
    const { result } = run([ins({ slot: 99, capacity_lb: 2500 })], [{ ...span, fromRef: 'arm:arm:99' }]);
    expect(result.components.find(c => c.id === 'i')).toMatchObject({ status: 'fail', usage_pct: null });
  });
  it('does not manufacture a zero-demand pass for an unconnected insulator', () => {
    const { result } = run([ins({ capacity_lb: 2500 })], []);
    expect(result.components.find(c => c.id === 'i')).toMatchObject({ status: 'fail', usage_pct: null, demand_lb: null });
  });
  it('keeps unknown capacity null even when conductor demand is available', () => {
    const { result } = run([ins()]); const c = result.components.find(c => c.id === 'i');
    expect(c?.demand_lb).toBeGreaterThan(100); expect(c?.capacity_lb).toBeNull(); expect(c?.status).toBe('fail');
  });
  it('carries the corrected values through line aggregation', () => {
    const { a, b } = run([ins({ capacity_lb: 2500 })]);
    const r = analyzeLine([a, b], [span], opts);
    expect(r.components.find(c => c.id === 'i')).toMatchObject({ capacity_lb: 2500, status: 'pass' });
    expect(r.status).toBe('pass');
  });
  it('includes mounted hanging cable demand in both insulator and parent arm', () => {
    const { a, b } = run([ins({ capacity_lb: 2500 })]);
    a.hangingCables = [{ id: 'h', label: 'Drop', mode: 'drop', size: '#4 ACSR', distance_ft: 10, heightFromTop_ft: 0, direction_deg: 0, mountRef: 'arm:arm:0' }];
    const r = analyzeStructure(a, [], { ...opts, poles: [a, b] });
    expect(r.components.find(c => c.id === 'i')?.demand_lb).toBeGreaterThan(0);
    expect(r.components.find(c => c.id === 'i')?.status).toBe('pass');
    expect(r.components.find(c => c.id === 'arm')?.stress_psi).toBeGreaterThan(0);
    expect(r.cables[0]?.height_ft).toBe(30);
  });
  it('does not hide invalid hanging cables behind valid span loads', () => {
    const { a, b } = run([ins({ capacity_lb: 2500 })]);
    a.hangingCables = [{ id: 'h', label: 'Drop', mode: 'drop', size: 'unknown', distance_ft: 10, heightFromTop_ft: 4, direction_deg: 0, mountRef: 'ins:i' }];
    const r = analyzeStructure(a, [span], { ...opts, poles: [a, b] });
    expect(r.components.find(c => c.id === 'i')).toMatchObject({ status: 'fail', usage_pct: null });
  });
  it('rejects ambiguous hanging support associations in the cable report as well', () => {
    const { a, b } = run([ins({ capacity_lb: 2500 }), { ...ins({ capacity_lb: 2500 }), id: 'i2' }]);
    a.hangingCables = [{ id: 'h', label: 'Drop', mode: 'drop', size: '#4 ACSR', distance_ft: 10, heightFromTop_ft: 4, direction_deg: 0, mountRef: 'arm:arm:0' }];
    const r = analyzeStructure(a, [], { ...opts, poles: [a, b] });
    expect(r.cables[0]).toMatchObject({ status: 'fail', usage_pct: null });
  });
});