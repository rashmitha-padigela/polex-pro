// @vitest-environment jsdom
import React, { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { AttributeTable } from '@/components/pole-designer/AttributeTable';
import type { PoleState } from '@/components/pole-designer/types';
import { guyDimensions } from '../guy-anchor';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let container: HTMLDivElement, root: Root;
let saved: PoleState[] = [];
beforeEach(() => { localStorage.clear(); saved = []; container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container); });
afterEach(() => { act(() => root.unmount()); container.remove(); });
const initial: PoleState[] = [{ id: 'p', label: 'P', type: 'wood', height_ft: 40, groundEmbed_ft: 6, poleClass: '4', layoutX_ft: 0, attachments: [{ id: 'g', name: 'Guy', kind: 'guy', heightFromTop: 4, rotation_deg: 0, tilt_deg: 0, mountingAngle_deg: 0, props: { guyWireSize: '3/8" EHS', anchorRodSize: '3/4" x 8\'', leadLength_ft: 20, direction_deg: 90 } }] }];
function Harness() {
  const [poles, setPoles] = useState<PoleState[]>(() => JSON.parse(localStorage.getItem('guy-test-design') ?? JSON.stringify(initial)));
  saved = poles;
  return <AttributeTable open poles={poles} selectedIds={[]} onClose={() => {}} onSelectionChange={() => {}} onBulkUpdate={() => {}} onUpdateDesign={next => { localStorage.setItem('guy-test-design', JSON.stringify(next)); setPoles(next); }} />;
}
function select(label: string, value: string) {
  const input = container.querySelector(`[aria-label="${label}"]`);
  if (!(input instanceof HTMLSelectElement)) throw new Error(`Missing selector: ${label}`);
  act(() => { input.value = value; input.dispatchEvent(new Event('change', { bubbles: true })); });
}
function click(text: string) {
  const button = [...container.querySelectorAll('button')].find(b => b.textContent?.includes(text));
  if (!button) throw new Error(`Missing action: ${text}`);
  act(() => button.click());
}
it('selects strand and rod sizes through existing controls and restores the same saved engineering values', () => {
  act(() => root.render(<Harness />));
  click('Guys & Anchors');
  const checkbox = container.querySelector('[aria-label="Select Guy"]');
  if (!(checkbox instanceof HTMLInputElement)) throw new Error('Missing guy selection');
  act(() => checkbox.click());
  select('Edit field', 'guyWireSize'); select('Edit value', '5/8" EHS'); click('Apply to Selected');
  expect(saved[0]?.attachments[0]?.props.guyRbs_lb).toBe(42400);
  select('Edit field', 'anchorRodSize'); select('Edit value', '1" x 10\''); click('Apply to Selected');
  expect(guyDimensions(saved[0]?.attachments[0]?.props ?? {})).toEqual({ wireDiameter_in: 0.625, rodDiameter_in: 1, rodLength_ft: 10 });
  act(() => root.unmount()); root = createRoot(container); act(() => root.render(<Harness />));
  expect(saved[0]?.attachments[0]?.props.guyRbs_lb).toBe(42400);
  expect(guyDimensions(saved[0]?.attachments[0]?.props ?? {})).toEqual({ wireDiameter_in: 0.625, rodDiameter_in: 1, rodLength_ft: 10 });
});