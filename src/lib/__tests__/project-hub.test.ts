import { describe, it, expect } from 'vitest';
import { parseProjectImport, projectMetrics, PROJECT_STATUSES, validateProjectDesign } from '../project-hub';
const pole = { id: 'p1', label: 'A', type: 'wood', height_ft: 40, groundEmbed_ft: 6, layoutX_ft: 0, poleClass: '2', attachments: [] };
function file(raw: unknown, name = 'design.polex') { const text = JSON.stringify(raw); return { name, size: text.length, text: async () => text } as File; }
describe('Projects hub', () => {
  it('preserves native attributes and IDs', async () => { const p = { ...pole, attributes: { stockNumber: 'CLIENT-42' } }; const result = await parseProjectImport(file({ design: { poles: [p], spans: [] }, projectName: 'Feeder 42' })); expect(result.name).toBe('Feeder 42'); expect(result.design.poles[0]).toEqual(p); });
  it('rejects duplicate pole IDs before creation', () => { expect(() => validateProjectDesign({ poles: [pole,pole], spans: [] })).toThrow('duplicate pole IDs'); });
  it('rejects spans without endpoint poles', () => { expect(() => validateProjectDesign({ poles: [pole], spans: [{ id: 's1', fromPoleId: 'p1', toPoleId: 'missing', fromRef: '', toRef: '', sag_ft: 2, tension_lb: 500 }] })).toThrow('missing endpoint'); });
  it('does not infer route length when spans lack lengths', () => { expect(projectMetrics({ poles: [pole], spans: [{ span_ft: null }] })?.route_ft).toBeNull(); });
  it('maps in-progress, not-started, review and completion to existing statuses', () => { expect(PROJECT_STATUSES.active.label).toBe('In Progress'); expect(PROJECT_STATUSES.planning.label).toBe('Not Started'); expect(PROJECT_STATUSES.on_hold.label).toBe('Under Review'); expect(PROJECT_STATUSES.completed.label).toBe('Completed'); });
  it('does not claim certification from a completed lifecycle', () => { expect(PROJECT_STATUSES.completed.phase).not.toMatch(/certified|PASS/i); });
  it('rejects files exceeding 80 MB', async () => { await expect(parseProjectImport({ name:'large.json', size: 80*1024*1024+1 } as File)).rejects.toThrow('80 MB'); });
});