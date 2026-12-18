import { describe, it, expect } from 'vitest';
import { evaluateLookup, convert, bestLibraryMatch } from './auto-resolve';
import { BUILTIN } from './library-catalog';
const src = (key: string, value: number | string, unit: string, confidence = 0.95, sourceUrl = 'https://mfr.example/x') => ({ key, value, unit, sourceUrl, sourceTitle: 't', confidence });
const num = new Set(['weight_lb', 'capacity_lb', 'mor_ksi']);
describe('auto-resolve', () => {
  it('converts kg to lb', () => expect(convert('weight_lb', 10, 'kg')).toBeCloseTo(22.0462));
  it('rejects uncited values', () => expect(evaluateLookup([src('weight_lb', 5, 'lb', 0.99, '')], {}, num)[0].verdict).toBe('rejected'));
  it('flags conflicting sources', () => expect(evaluateLookup([src('capacity_lb', 10000, 'lb'), src('capacity_lb', 12500, 'lb')], {}, num)[0].verdict).toBe('conflict'));
  it('flags conflict with current value', () => expect(evaluateLookup([src('weight_lb', 20, 'lb')], { weight_lb: 10 }, num)[0].verdict).toBe('conflict'));
  it('rejects implausible values', () => expect(evaluateLookup([src('mor_ksi', 900, 'ksi')], {}, num)[0].verdict).toBe('rejected'));
  it('needs verification below 85% confidence', () => expect(evaluateLookup([src('weight_lb', 12, 'lb', 0.6)], {}, num)[0].verdict).toBe('verify'));
  it('accepts cited high-confidence value', () => { const p = evaluateLookup([src('weight_lb', 12, 'lb')], {}, num)[0]; expect(p.verdict).toBe('accepted'); expect(p.value).toBe('12'); });
  it('prefers client library over standard', () => {
    const b = BUILTIN.find(e => e.category === 'poles')!;
    const client = { ...b, label: b.label + ' CLIENT', source: 'client.xlsx' };
    expect(bestLibraryMatch([...BUILTIN, client], 'poles', 'CLIENT').tier).toBe('client');
  });
});
