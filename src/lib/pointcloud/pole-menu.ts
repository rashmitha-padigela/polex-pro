// Right-click pole menu state. The 3D layer opens it with the real LiDAR point
// under the cursor (absolute source coordinates); the HTML menu performs actions.
import { useSyncExternalStore } from "react";

export interface PoleMenu {
  sx: number; sy: number; // screen position
  bounds: { left: number; top: number; right: number; bottom: number };
  /** Picked LiDAR point in original file coordinates and units. */
  point: { X: number; Y: number; Z: number; datasetId: string; dataset: string; index: number } | null;
}
let menu: PoleMenu | null = null; let openedAt = 0;
const subs = new Set<() => void>();
export const POLE_MENU_SETTINGS = { searchRadius_m: 0.5, removeTolerance_m: 1.5, gatherRadius_m: 0.6 };
export function openPoleMenu(m: PoleMenu) { menu = m; openedAt = performance.now(); subs.forEach((f) => f()); }
export function closePoleMenu() { menu = null; subs.forEach((f) => f()); }
export function poleMenuOpenedSince(t: number) { return openedAt >= t; }
export function usePoleMenu() { return useSyncExternalStore((f) => { subs.add(f); return () => subs.delete(f); }, () => menu, () => null); }

// Right-drag (pan) must not open the menu.
let downAt: { x: number; y: number } | null = null;
export function noteRightDown(x: number, y: number) { downAt = { x, y }; }
export function wasRightDrag(x: number, y: number) { return !!downAt && Math.hypot(x - downAt.x, y - downAt.y) > 5; }
