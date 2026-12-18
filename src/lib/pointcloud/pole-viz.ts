// Pole visualization state — display only. Kept apart from detection results
// and classification so changing a setting never reruns any processing.
import { useSyncExternalStore } from "react";

export interface PoleViz {
  showPoles: boolean; poleColor: string; focus: boolean; isolate: boolean; showBoxes: boolean;
  /** Flat design-ground slab drawn at the poles' current base elevation. */
  showElevationBox: boolean;
  /** Design pole display: shaft model, name tag/marker, attached hardware. */
  showPoleModel: boolean; showPoleMarker: boolean; showPoleComponents: boolean;
  /** Opacity of points that are not poles (0.05–1). */
  otherOpacity: number;
  /** Fraction of non-pole points drawn (0.05–1). Pole points are always drawn. */
  density: number;
}
export const DEFAULT_POLE_VIZ: PoleViz = { showPoles: true, poleColor: "#ffb300", focus: false, isolate: false, showBoxes: true, showElevationBox: false, showPoleModel: true, showPoleMarker: true, showPoleComponents: true, otherOpacity: 1, density: 1 };
const KEY = "pole-viz:v2";

function load(): PoleViz {
  if (typeof window === "undefined") return DEFAULT_POLE_VIZ;
  try { return { ...DEFAULT_POLE_VIZ, ...JSON.parse(localStorage.getItem(KEY) ?? "{}") }; } catch { return DEFAULT_POLE_VIZ; }
}

export interface PoleSel { datasetId: string; poleId: number }
let state: { viz: PoleViz; sel: PoleSel | null; loaded: boolean } = { viz: DEFAULT_POLE_VIZ, sel: null, loaded: false };
const subs = new Set<() => void>();
const emit = () => subs.forEach((f) => f());

export function usePoleViz() {
  return useSyncExternalStore(
    (f) => { subs.add(f); if (!state.loaded && typeof window !== "undefined") { state = { ...state, viz: load(), loaded: true }; queueMicrotask(emit); } return () => subs.delete(f); },
    () => state, () => state,
  );
}
export function setPoleViz(p: Partial<PoleViz>) {
  state = { ...state, viz: { ...state.viz, ...p } };
  try { localStorage.setItem(KEY, JSON.stringify(state.viz)); } catch { /* storage unavailable */ }
  emit();
}
export function resetPoleViz() { setPoleViz(DEFAULT_POLE_VIZ); }
export function selectDetectedPole(sel: PoleSel | null) { state = { ...state, sel }; emit(); }
export function getPoleSel() { return state.sel; }
export function getPoleVizState() { return state; }
