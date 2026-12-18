// @vitest-environment jsdom
import React, { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AttributePalette } from '@/components/corridor/AttributePalette';
import { PoleUnitTree } from '@/components/corridor/PoleUnitTree';
import { createDefaultPalette, instantiatePoleFromPalette, type CorridorAttributePalette } from '@/lib/corridor/palette';
import { createCorridorProjection, suggestUtmCrs } from '@/lib/corridor/coords';
(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
describe('Catalog-backed corridor control workflows', () => {
  let container: HTMLDivElement; let root: Root;
  beforeEach(() => { window.localStorage.clear(); container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container); });
  afterEach(() => { act(() => root.unmount()); container.remove(); });
  it('applying the palette to all poles submits the existing scope callback', () => {
    const apply = vi.fn();
    function Harness() { const [palette, setPalette] = useState<CorridorAttributePalette>(createDefaultPalette); return React.createElement(AttributePalette, { open: true, palette, hasExistingPoles: true, selectedCount: 1, onChange: setPalette, onApplyAndStart: apply, onClose: () => {} }); }
    act(() => root.render(React.createElement(Harness)));
    const applyButton = Array.from(container.querySelectorAll('button')).find(b => b.textContent?.includes('Apply and Start')); if (!applyButton) throw new Error('Apply action missing');
    act(() => applyButton.click());
    const allButton = Array.from(container.querySelectorAll('button')).find(b => b.textContent?.includes('All poles in this route')); if (!allButton) throw new Error('Bulk action missing');
    act(() => allButton.click()); expect(apply).toHaveBeenCalledWith('all');
  });
  it('selecting C3 removes its parent crossarm through the shared unit mutation', () => {
    const origin = { lat: 39.76841234, lng: -86.15811234 }; const proj = createCorridorProjection(suggestUtmCrs(origin.lat, origin.lng), origin); const p = instantiatePoleFromPalette(createDefaultPalette(), { ...origin, ...proj.latLngToProjected(origin.lat, origin.lng), crsId: proj.crs.id }, []);
    const update = vi.fn(); const move = vi.fn();
    act(() => root.render(React.createElement(PoleUnitTree, { pole: p, spans: [], poles: [p], proj, selectedEquipId: null, onSelectEquip: () => {}, onUpdatePole: update, onMoveByCoords: move, onOpenCrsDialog: () => {} })));
    const unit = container.querySelector('[aria-label="Pole Assembly Unit"]'); if (!(unit instanceof HTMLSelectElement)) throw new Error('Unit selector missing');
    act(() => { unit.value = 'C3'; unit.dispatchEvent(new Event('change', { bubbles: true })); });
    expect(update.mock.calls[0]?.[0]).toBe(p.id); expect(update.mock.calls[0]?.[1].unit.crossarms).toHaveLength(0); expect(update.mock.calls[0]?.[1].unit.insulators).toHaveLength(3); expect(update.mock.calls[0]?.[1].lat).toBe(p.lat);
    const apply = Array.from(container.querySelectorAll('button')).find(b => b.textContent?.includes('Move Pole by Easting')); if (!apply) throw new Error('Coordinate action missing'); act(() => apply.click()); expect(move.mock.calls[0]?.[1]).toBeCloseTo(origin.lat, 8); expect(move.mock.calls[0]?.[2]).toBeCloseTo(origin.lng, 8);
  });
});
