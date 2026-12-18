// ============================================================================
// Framing rules: phase configuration + dead-end layout -> crossarms/insulators
// ----------------------------------------------------------------------------
// Deterministic, pure functions. Given a phase configuration and a dead-end
// layout they return the arms and insulators that frame the structure. Every
// produced item stays fully editable afterwards — the rules only decide the
// STARTING arrangement.
//
// Re-framing (e.g. the user switches single -> three phase) reuses the ids of
// the previous arms/insulators position by position, so spans already attached
// to those endpoints re-bind instead of being dropped.
// ============================================================================

import {
  PHASE_LETTERS, phaseCount, uid,
  type CrossarmConfig, type DeadEndLayout, type InsulatorConfig,
  type PhaseConfig, type PoleAssemblyConfig,
} from "./model";
import { findAssemblyUnit, findInsulatorSpec } from "@/components/pole-designer/insulators";
import type { MountSide } from "@/components/pole-designer/types";

export interface FramingOptions {
  phases: PhaseConfig;
  neutral: boolean;
  deadEnd: DeadEndLayout;
  /** Arm length override (ft); omitted = derived from the phase count. */
  crossarm_ft?: number;
  /** Phase spacing override (in). */
  phaseSpacing_in?: number;
  /** Height of the top arm below the pole top (ft). */
  topArmHeightFromTop_ft?: number;
  insulatorType?: string;
  /** Previous framing whose ids should be preserved where possible. */
  reuse?: { crossarms: CrossarmConfig[]; insulators: InsulatorConfig[] };
}

export interface Framing {
  crossarms: CrossarmConfig[];
  insulators: InsulatorConfig[];
}

const isDeadEnd = (d: DeadEndLayout) => d !== "none";

export function defaultArmLength_ft(phases: PhaseConfig, deadEnd: DeadEndLayout): number {
  const n = phaseCount(phases);
  if (n <= 1) return isDeadEnd(deadEnd) ? 6 : 4;
  if (n === 2) return isDeadEnd(deadEnd) ? 8 : 6;
  if (n === 3) return isDeadEnd(deadEnd) ? 10 : 8;
  return 10;
}

export function defaultPhaseSpacing_in(phases: PhaseConfig, deadEnd: DeadEndLayout): number {
  const n = phaseCount(phases);
  if (n <= 2) return 30;
  return isDeadEnd(deadEnd) ? 37 : 42;
}

export function defaultInsulatorType(deadEnd: DeadEndLayout): string {
  if (deadEnd === "none") return "Pin Insulator";
  if (deadEnd === "vertical") return "Strain Insulator";
  return "Dead-End Insulator";
}

/** Arms required by a layout: side, rotation and role. */
function armPlan(deadEnd: DeadEndLayout): { mountSide: MountSide; rotation_deg: number; role: "primary" | "secondary" }[] {
  switch (deadEnd) {
    case "double":
      return [
        { mountSide: "front", rotation_deg: 0, role: "primary" },
        { mountSide: "back", rotation_deg: 0, role: "secondary" },
      ];
    case "corner":
      return [
        { mountSide: "front", rotation_deg: 0, role: "primary" },
        { mountSide: "left", rotation_deg: 90, role: "secondary" },
      ];
    case "vertical":
      return [];
    default:
      return [{ mountSide: "front", rotation_deg: 0, role: "primary" }];
  }
}

/** Horizontal string direction for a layout: -1 = left, +1 = right, 0 = down. */
function stringDirection(deadEnd: DeadEndLayout, role: "primary" | "secondary"): number {
  switch (deadEnd) {
    case "left": return -1;
    case "right": return 1;
    case "horizontal": return 1;
    case "double":
    case "corner": return role === "primary" ? 1 : -1;
    default: return 0;
  }
}

export function buildFraming(opts: FramingOptions): Framing {
  const n = phaseCount(opts.phases);
  const perArm = n + (opts.neutral ? 1 : 0);
  const armLen = opts.crossarm_ft ?? defaultArmLength_ft(opts.phases, opts.deadEnd);
  const spacing = opts.phaseSpacing_in ?? defaultPhaseSpacing_in(opts.phases, opts.deadEnd);
  const insType = opts.insulatorType ?? defaultInsulatorType(opts.deadEnd);
  const spec = findInsulatorSpec(insType);
  const topArm = opts.topArmHeightFromTop_ft ?? 1.5;
  const reuseArms = opts.reuse?.crossarms ?? [];
  const reuseIns = opts.reuse?.insulators ?? [];
  const armId = (i: number) => reuseArms[i]?.id ?? uid();
  const insId = (i: number) => reuseIns[i]?.id ?? uid();

  const crossarms: CrossarmConfig[] = [];
  const insulators: InsulatorConfig[] = [];
  let insIndex = 0;

  // Armless (vertical) construction: strings stack down the pole face.
  if (opts.deadEnd === "vertical" || (opts.phases === "single" && opts.deadEnd === "none" && armLen <= 0)) {
    for (let i = 0; i < perArm; i++) {
      insulators.push({
        id: insId(insIndex++),
        type: insType,
        mount: "pole-side",
        mountSide: i % 2 ? "back" : "front",
        heightFromTop_ft: +(topArm + i * (spacing / 12)).toFixed(2),
        phase: i < n ? PHASE_LETTERS[i] : "N",
        orientation: "vertical",
        rotation_deg: 0,
        tilt_deg: 0,
        flipped: false,
        deadEnd: isDeadEnd(opts.deadEnd),
        height_in: spec?.geometry.height_in,
        diameter_in: spec?.geometry.diameter_in,
      });
    }
    return { crossarms, insulators };
  }

  const plan = armPlan(opts.deadEnd);
  plan.forEach((a, armIdx) => {
    const arm: CrossarmConfig = {
      id: armId(armIdx),
      armType: isDeadEnd(opts.deadEnd) ? "Dead-End" : "Tangent",
      length_ft: armLen,
      thickness_in: 4.75,
      material: "Wood",
      heightFromTop_ft: +(topArm + armIdx * (opts.deadEnd === "double" ? 0 : 0)).toFixed(2),
      mountSide: a.mountSide,
      rotation_deg: a.rotation_deg,
      insulatorQty: perArm,
      phaseSpacing_in: spacing,
      role: a.role,
    };
    crossarms.push(arm);

    const dir = stringDirection(opts.deadEnd, a.role);
    for (let i = 0; i < perArm; i++) {
      insulators.push({
        id: insId(insIndex++),
        type: insType,
        crossarmId: arm.id,
        slot: i,
        mount: "crossarm",
        mountSide: a.mountSide,
        heightFromTop_ft: arm.heightFromTop_ft,
        phase: i < n ? PHASE_LETTERS[i] : "N",
        orientation: dir === 0 ? "vertical" : "horizontal",
        // Relative body rotation. The parent's complete crossarm transform is
        // applied by the mounting frame, so copying arm yaw here doubled it.
        rotation_deg: 0,
        tilt_deg: 0,
        flipped: dir < 0,
        deadEnd: isDeadEnd(opts.deadEnd),
        height_in: spec?.geometry.height_in,
        diameter_in: spec?.geometry.diameter_in,
      });
    }
  });

  return { crossarms, insulators };
}

/** Re-frame a config in place (returns a new config) keeping equipment intact. */
export function reframe(
  cfg: PoleAssemblyConfig,
  patch: Partial<Pick<PoleAssemblyConfig, "phases" | "neutral" | "deadEnd">> & {
    crossarm_ft?: number; phaseSpacing_in?: number; insulatorType?: string;
  },
): PoleAssemblyConfig {
  const phases = patch.phases ?? cfg.phases;
  const neutral = patch.neutral ?? cfg.neutral;
  const deadEnd = patch.deadEnd ?? cfg.deadEnd;
  const framing = buildFraming({
    phases, neutral, deadEnd,
    crossarm_ft: patch.crossarm_ft,
    phaseSpacing_in: patch.phaseSpacing_in,
    insulatorType: patch.insulatorType,
    topArmHeightFromTop_ft: cfg.crossarms[0]?.heightFromTop_ft,
    reuse: { crossarms: cfg.crossarms, insulators: cfg.insulators },
  });
  return { ...cfg, phases, neutral, deadEnd, ...framing };
}

/** Framing derived from a named assembly unit, when the source gave one. */
export function framingFromUnit(code: string, deadEnd: DeadEndLayout = "none"): Framing | null {
  const unit = findAssemblyUnit(code);
  if (!unit) return null;
  const phases: PhaseConfig = unit.phases >= 6 ? "three-double" : unit.phases === 2 ? "two" : unit.phases === 1 ? "single" : "three";
  return buildFraming({
    phases,
    neutral: unit.neutral,
    deadEnd,
    crossarm_ft: unit.crossarm_ft,
    phaseSpacing_in: unit.phaseSpacing_in,
    insulatorType: unit.insulatorType,
  });
}
