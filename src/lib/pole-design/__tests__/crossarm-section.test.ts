import { describe, expect, it } from 'vitest';
import { crossarmSection } from '../crossarm-section';
import { analyzeStructure } from '../analysis-report';
import { auditDesign, fieldFailure } from '@/lib/plscadd/export-audit';
import { attributeRows } from '@/lib/plscadd/attributes';
import type { Attachment, PoleState, Span } from '@/components/pole-designer/types';

const props = { material: 'Wood', thickness_in: 3.625, depth_in: 4.625, size_ft: 10, weight_lb: 67, normalStress_psi: 7400, insulatorQty: 3, _manualRotation: 1 };
const arm: Attachment = { id: 'arm', name: '10 ft Wood Tangent Crossarm', kind: 'crossarm', heightFromTop: 3, rotation_deg: 0, tilt_deg: 0, mountingAngle_deg: 0, props };
const pole: PoleState = { id: 'a', label: 'Pole A', type: 'wood', species: 'SP', poleClass: '4', height_ft: 46, groundEmbed_ft: 6, layoutX_ft: 0, layoutZ_ft: 0, topCircumference_in: 21, circumference6ftFromButt_in: 33.5, attributes: { mor_ksi: 8, density_lb_ft3: 50, ultimateLoad_kips: 0 }, attachments: [arm] };
const span: Span = { id: 's', fromPoleId: 'a', toPoleId: 'b', fromRef: 'arm:arm:0', toRef: 'arm:arm:0', conductorType: 'primary', size: '#4 ACSR', sag_ft: 2, tension_lb: 100, span_ft: 200, color: '' };
const other: PoleState = { ...pole, id: 'b', layoutX_ft: 200 };
const opts = { district: 'light' as const, grade: 'C' as const, poles: [pole, other] };

describe('crossarm geometry and alternate pole rating safety', () => {
  it('calculates solid rectangular wood section moduli in cubic inches', () => {
    expect(crossarmSection(props).sx).toBeCloseTo(12.923502604166666, 10);
    expect(crossarmSection(props).sz).toBeCloseTo(10.129231770833334, 10);
  });
  it('preserves entered moduli rather than replacing them with geometric values', () => {
    expect(crossarmSection({ ...props, sectionX_in3: 9, sectionZ_in3: 7 })).toMatchObject({ sx: 9, sz: 7, xDerived: false, zDerived: false });
  });
  it('does not hide invalid entered moduli with a derived fallback', () => {
    expect(crossarmSection({ ...props, sectionX_in3: 0 }).sx).toBeNull();
  });
  it.each(['Steel', 'FRP', ''])('does not infer a solid section for %s', material => {
    expect(crossarmSection({ ...props, material }).sx).toBeNull();
  });
  it('does not treat hollow wood geometry as solid', () => {
    expect(crossarmSection({ ...props, geometry: 'Hollow' }).sx).toBeNull();
  });
  it('uses derived moduli in actual crossarm analysis without writing into the design', () => {
    const c = analyzeStructure(pole, [span], opts).components.find(c => c.id === 'arm');
    expect(c?.usage_pct).toBeGreaterThan(0);
    expect(c?.status).toBe('pass');
    expect(arm.props['sectionX_in3']).toBeUndefined();
  });
  it('still blocks strength checks when allowable material stress is missing', () => {
    const p = { ...pole, attachments: [{ ...arm, props: { ...props, normalStress_psi: '' } }] };
    expect(analyzeStructure(p, [span], { ...opts, poles: [p, other] }).components.find(c => c.id === 'arm')).toMatchObject({ usage_pct: null, status: 'fail' });
  });
  it('does not fabricate a zero-demand pass for an unconnected crossarm', () => {
    expect(analyzeStructure(pole, [], opts).components.find(c => c.id === 'arm')).toMatchObject({ usage_pct: null, status: 'fail' });
  });
  it('marks zero alternative ultimate load unused when MOR and section inputs exist', () => {
    const report = auditDesign([pole], [span], opts);
    expect(report.checks.find(c => c.rowId === 'a' && c.key === 'ultimateLoad_kips')?.status).toBe('not-applicable');
    expect(report.checks.find(c => c.rowId === 'a/arm' && c.key === 'sectionX_in3')?.status).toBe('not-applicable');
    expect(pole.attributes?.['ultimateLoad_kips']).toBe(0);
  });
  it('rejects zero when no MOR alternative is available', () => {
    const row = attributeRows([{ ...pole, attributes: { ultimateLoad_kips: 0 } }], [])[0];
    if (!row) throw new Error('Missing fixture row');
    expect(fieldFailure(row, 'ultimateLoad_kips', 0)).not.toBeNull();
  });
  it('rejects zero for an explicitly nominal strength check', () => {
    const row = attributeRows([{ ...pole, attributes: { ...pole.attributes, libraryValues: JSON.stringify({ strengthchecktype: 'Nominal' }) } }], [])[0];
    if (!row) throw new Error('Missing fixture row');
    expect(fieldFailure(row, 'ultimateLoad_kips', 0)).not.toBeNull();
  });
  it('rejects negative ultimate loads even when MOR is present', () => {
    const row = attributeRows([pole], [])[0];
    if (!row) throw new Error('Missing fixture row');
    expect(fieldFailure(row, 'ultimateLoad_kips', -1)).not.toBeNull();
  });
});