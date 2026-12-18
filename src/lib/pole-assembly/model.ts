// ============================================================================
// Pole assembly configuration
// ----------------------------------------------------------------------------
// A single, serialisable description of everything that makes up a pole:
// the pole itself, its crossarms, insulators and equipment, plus where every
// value came from (`provenance`) and which values could NOT be determined
// (`undetected`).
//
// Rules that the rest of the feature relies on:
//   * Nothing here is ever invented. A field that a PDF/photo did not contain
//     is listed in `undetected` and keeps the engineering default only when the
//     user accepts it in the review step.
//   * The 3D scene renders exclusively from the values in this config (via
//     `to-pole-state.ts`), so any edit — height, arm length, insulator type,
//     mount height, orientation — is reflected immediately.
// ============================================================================

import type { AttachmentKind, MountSide, PoleType } from "@/components/pole-designer/types";

/** Where a value came from. `default` = engineering default, not measured. */
export type Provenance = "pdf" | "photo" | "default" | "manual";

/** Number of energised phases framed on the structure. */
export type PhaseConfig = "single" | "two" | "three" | "three-double";

export const PHASE_CONFIGS: { id: PhaseConfig; label: string; conductors: number }[] = [
  { id: "single", label: "Single phase", conductors: 1 },
  { id: "two", label: "Two phase", conductors: 2 },
  { id: "three", label: "Three phase", conductors: 3 },
  { id: "three-double", label: "Three phase, double circuit", conductors: 6 },
];

export function phaseCount(p: PhaseConfig): number {
  return PHASE_CONFIGS.find((x) => x.id === p)?.conductors ?? 3;
}

/** Dead-end arrangements supported by the framing rules. */
export type DeadEndLayout =
  | "none"
  | "left"
  | "right"
  | "double"
  | "corner"
  | "vertical"
  | "horizontal";

export const DEAD_END_LAYOUTS: { id: DeadEndLayout; label: string; description: string }[] = [
  { id: "none", label: "Tangent (no dead-end)", description: "Straight-line construction with pin/post insulators." },
  { id: "left", label: "Left dead-end", description: "Strings terminate on the left face of a single arm." },
  { id: "right", label: "Right dead-end", description: "Strings terminate on the right face of a single arm." },
  { id: "double", label: "Double dead-end", description: "Two arms, strings terminating in both directions." },
  { id: "corner", label: "Corner dead-end", description: "Two arms at 90° for a line angle termination." },
  { id: "vertical", label: "Vertical dead-end", description: "Armless — strings stacked on the pole face." },
  { id: "horizontal", label: "Horizontal dead-end", description: "Single arm, horizontal strain strings." },
];

export type InsulatorOrientation = "vertical" | "horizontal";

export interface CrossarmConfig {
  id: string;
  /** "Tangent" | "Dead-End" — matches the designer's crossarm types. */
  armType: string;
  length_ft: number;
  thickness_in: number;
  material: string;
  heightFromTop_ft: number;
  mountSide: MountSide;
  rotation_deg: number;
  /** Insulator positions available on this arm. */
  insulatorQty: number;
  phaseSpacing_in: number;
  /** Set when this arm is one half of a double / corner dead-end. */
  role?: "primary" | "secondary";
}

export interface InsulatorConfig {
  id: string;
  type: string;
  /** Parent arm, when crossarm mounted. */
  crossarmId?: string;
  slot?: number;
  mount: "pole-top" | "pole-side" | "crossarm";
  mountSide: MountSide;
  heightFromTop_ft: number;
  phase: string;
  orientation: InsulatorOrientation;
  rotation_deg: number;
  tilt_deg: number;
  /** Mirrors the string about its mount point (left/right dead-end). */
  flipped: boolean;
  /** Explicit dimensions when the source drawing gave them. */
  height_in?: number;
  diameter_in?: number;
  /** Dead-end / strain string that pulls away from the structure. */
  deadEnd?: boolean;
}

export interface EquipmentConfig {
  id: string;
  kind: AttachmentKind;
  name: string;
  heightFromTop_ft: number;
  mountSide: MountSide;
  rotation_deg: number;
  props: Record<string, string | number>;
}

export interface PoleAssemblyConfig {
  label: string;
  type: PoleType;
  height_ft: number;
  poleClass: string;
  species: string;
  groundEmbed_ft: number;
  /** Butt / top diameters when the drawing dimensioned them (inches). */
  buttDiameter_in?: number;
  topDiameter_in?: number;
  phases: PhaseConfig;
  neutral: boolean;
  deadEnd: DeadEndLayout;
  crossarms: CrossarmConfig[];
  insulators: InsulatorConfig[];
  equipment: EquipmentConfig[];
  gpsLat?: number;
  gpsLng?: number;
  /** Assembly unit code when the source named one. */
  unitCode?: string;
  provenance: Record<string, Provenance>;
  /** Field paths the source did not contain; user must confirm or fill them. */
  undetected: string[];
  notes: string[];
}

export const uid = () => Math.random().toString(36).slice(2, 10);

export const PHASE_LETTERS = ["A", "B", "C", "A2", "B2", "C2"];

/** Engineering defaults — always flagged `default` so the UI can show it. */
export function emptyAssembly(label = "Pole A"): PoleAssemblyConfig {
  return {
    label,
    type: "wood",
    height_ft: 40,
    poleClass: "Class 4",
    species: "SP",
    groundEmbed_ft: 6,
    phases: "three",
    neutral: true,
    deadEnd: "none",
    crossarms: [],
    insulators: [],
    equipment: [],
    provenance: {},
    undetected: [],
    notes: [],
  };
}

export function markProvenance(
  cfg: PoleAssemblyConfig, field: string, source: Provenance,
): void {
  cfg.provenance[field] = source;
  if (source === "default") {
    if (!cfg.undetected.includes(field)) cfg.undetected.push(field);
  } else {
    cfg.undetected = cfg.undetected.filter((f) => f !== field);
  }
}

export function provenanceOf(cfg: PoleAssemblyConfig, field: string): Provenance {
  return cfg.provenance[field] ?? "default";
}

/** Human labels for the review table. */
export const PROVENANCE_LABEL: Record<Provenance, string> = {
  pdf: "From PDF",
  photo: "From image",
  default: "Not detected — default",
  manual: "Edited",
};
