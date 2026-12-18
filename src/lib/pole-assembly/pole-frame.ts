import type { PoleState } from "@/components/pole-designer/types";
import { aboveGroundHeight } from "@/components/pole-designer/types";

/** Same complete-length taper as the rendered cylinder; no change to pole dimensions. */
export function poleBodyRadii(pole: PoleState) {
  const top = pole.type === "steel" ? 0.32 : 0.35;
  const bottom = pole.type === "concrete" ? 0.72 : pole.type === "steel" ? 0.45 : 0.6;
  if (pole.type !== "wood" || !pole.topCircumference_in) return { top, bottom };
  const measuredTop = pole.topCircumference_in / (24 * Math.PI);
  if (!pole.circumference6ftFromButt_in || pole.height_ft <= 6) return { top: measuredTop, bottom: measuredTop };
  const r6 = pole.circumference6ftFromButt_in / (24 * Math.PI);
  return { top: measuredTop, bottom: Math.max(measuredTop, measuredTop + (r6 - measuredTop) * pole.height_ft / (pole.height_ft - 6)) };
}

export function poleSurfaceRadius(pole: PoleState, y: number): number {
  const { top, bottom } = poleBodyRadii(pole);
  const t = Math.max(0, Math.min(1, (y + pole.height_ft - aboveGroundHeight(pole)) / pole.height_ft));
  return bottom + (top - bottom) * t;
}

export function rotatePoleOffset<T extends { x: number; y: number; z: number }>(v: T, pole: Pick<PoleState, "headingDeg">) {
  const angle = -(pole.headingDeg ?? 0) * Math.PI / 180;
  return { x: Math.cos(angle) * v.x + Math.sin(angle) * v.z, y: v.y, z: -Math.sin(angle) * v.x + Math.cos(angle) * v.z };
}

export function attachmentHeight(above: number, depth: number): number {
  return Math.min(above, Math.max(Math.min(0.5, above), above - (Number.isFinite(depth) ? depth : 0)));
}