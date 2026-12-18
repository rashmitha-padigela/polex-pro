import { describe, expect, it } from 'vitest';
import { lookupStandardConductor, standardConductorItems } from './standard-conductors';
import { matchCatalog } from './matching';
import { designParts } from './design-items';

describe('standard conductors', () => {
  it('resolves Devil Backbone code words', () => {
    expect(lookupStandardConductor('tulip_aac')?.rts_lb).toBe(6150);
    expect(lookupStandardConductor('oriole_acsr')?.stranding).toBe('30/7');
    expect(lookupStandardConductor('drake_acsr')?.diameter_in).toBe(1.108);
    expect(lookupStandardConductor('3_8-7_strand_ehs_steel')?.rts_lb).toBe(15400);
  });
  it('rejects conflicting material and unknown names', () => {
    expect(lookupStandardConductor('tulip_acsr')).toBeUndefined();
    expect(lookupStandardConductor('mystery wire')).toBeUndefined();
  });
  it('imported spans match exactly', () => {
    const poles = [{ id: 'a', label: '71', attachments: [] }, { id: 'b', label: '72', attachments: [] }] as never[];
    const spans = ['tulip_aac', 'drake_acsr'].map((size, i) => ({ id: `s${i}`, fromPoleId: 'a', toPoleId: 'b', size, conductorType: 'primary' })) as never[];
    const parts = designParts(poles, spans).filter(p => p.category === 'conductor');
    const m = matchCatalog(parts, standardConductorItems());
    expect(m.map(x => x.status)).toEqual(['exact', 'exact']);
  });
});
