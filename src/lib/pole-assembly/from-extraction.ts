// ============================================================================
// ExtractedAssembly -> PoleAssemblyConfig
// ----------------------------------------------------------------------------
// Everything the source actually contained is adopted verbatim and tagged with
// its provenance. Everything else falls back to a clearly-labelled engineering
// default AND is recorded in `undetected`, so the review step can ask the user
// to confirm or correct it before the pole is generated.
// ============================================================================

import {
  emptyAssembly, markProvenance, phaseCount, uid, PHASE_LETTERS,
  type PoleAssemblyConfig, type Provenance,
  type CrossarmConfig, type InsulatorConfig, type EquipmentConfig,
  type PhaseConfig, type DeadEndLayout,
} from "./model";
import { buildFraming, defaultArmLength_ft, defaultInsulatorType, defaultPhaseSpacing_in } from "./framing";
import type { ExtractedAssembly } from "./extract.functions";
import { findInsulatorSpec } from "@/components/pole-designer/insulators";
import type { AttachmentKind, MountSide, PoleType } from "@/components/pole-designer/types";

const EQUIPMENT_DEFAULTS: Record<string, { name: string; heightFromTop_ft: number; props: Record<string, string | number> }> = {
  transformer: { name: "Transformer", heightFromTop_ft: 8, props: { kva: 25, primaryVoltage_V: 7200, secondaryVoltage_V: 240, bushings: 2 } },
  arrester: { name: "Lightning Arrester", heightFromTop_ft: 3, props: { voltage_kV: 10 } },
  fuse: { name: "Fuse Cutout", heightFromTop_ft: 3, props: { rating_A: 100, voltage_kV: 15 } },
  regulator: { name: "Voltage Regulator", heightFromTop_ft: 10, props: { kva: 100, voltage_kV: 7.2 } },
  streetlight: { name: "Street Light", heightFromTop_ft: 4, props: { armLength_ft: 6 } },
  guy: { name: "Guy Assembly", heightFromTop_ft: 2, props: { leadLength_ft: 20, angle_deg: 45, direction_deg: 0 } },
  riser: { name: "Cable Riser", heightFromTop_ft: 6, props: {} },
  groundwire: { name: "Ground Wire", heightFromTop_ft: 0, props: {} },
  poletag: { name: "Pole Tag", heightFromTop_ft: 12, props: {} },
  bolt: { name: "Bolt", heightFromTop_ft: 5, props: {} },
  ringbolt: { name: "Ring Bolt", heightFromTop_ft: 5, props: {} },
};

export function assemblyFromExtraction(
  ex: ExtractedAssembly,
  source: Provenance,
  fallbackLabel: string,
): PoleAssemblyConfig {
  const cfg = emptyAssembly(ex.label ?? fallbackLabel);
  cfg.notes = [...ex.notes];
  markProvenance(cfg, "label", ex.label ? source : "default");

  const set = <K extends keyof PoleAssemblyConfig>(key: K, v: PoleAssemblyConfig[K] | undefined, field = String(key)) => {
    if (v === undefined) { markProvenance(cfg, field, "default"); return; }
    cfg[key] = v;
    markProvenance(cfg, field, source);
  };

  set("type", ex.poleType as PoleType | undefined);
  set("height_ft", ex.height_ft);
  set("poleClass", ex.poleClass);
  set("species", ex.species);
  if (ex.groundEmbed_ft !== undefined) {
    set("groundEmbed_ft", ex.groundEmbed_ft);
  } else {
    // Standard setting depth: 10% of length + 2 ft. Still flagged as derived.
    cfg.groundEmbed_ft = +(cfg.height_ft / 10 + 2).toFixed(1);
    markProvenance(cfg, "groundEmbed_ft", "default");
  }
  if (ex.buttDiameter_in !== undefined) set("buttDiameter_in", ex.buttDiameter_in);
  if (ex.topDiameter_in !== undefined) set("topDiameter_in", ex.topDiameter_in);
  if (ex.gpsLat !== undefined && ex.gpsLng !== undefined) {
    cfg.gpsLat = ex.gpsLat; cfg.gpsLng = ex.gpsLng;
    markProvenance(cfg, "gps", source);
  }
  if (ex.unitCode) { cfg.unitCode = ex.unitCode; markProvenance(cfg, "unitCode", source); }

  // ---- phase configuration -------------------------------------------------
  const insulatorsGiven = ex.insulators.length > 0;
  let phases: PhaseConfig | undefined = ex.phases;
  if (!phases && insulatorsGiven) {
    const energised = ex.insulators.filter((i) => (i.phase ?? "").toUpperCase() !== "N").length;
    phases = energised >= 6 ? "three-double" : energised >= 3 ? "three" : energised === 2 ? "two" : energised === 1 ? "single" : undefined;
  }
  set("phases", phases);
  const neutral = ex.neutral ?? (insulatorsGiven ? ex.insulators.some((i) => (i.phase ?? "").toUpperCase() === "N") : undefined);
  set("neutral", neutral);
  const deadEnd: DeadEndLayout | undefined = ex.deadEnd
    ?? (ex.crossarms.some((c) => (c.armType ?? "").toLowerCase().includes("dead"))
      ? (ex.crossarms.length > 1 ? "double" : "right")
      : undefined);
  set("deadEnd", deadEnd);

  // ---- crossarms -----------------------------------------------------------
  if (ex.crossarms.length) {
    cfg.crossarms = ex.crossarms.map((c, i): CrossarmConfig => {
      const armType = c.armType ?? (cfg.deadEnd === "none" ? "Tangent" : "Dead-End");
      if (!c.armType) markProvenance(cfg, `crossarms.${i}.armType`, "default");
      const length = c.length_ft ?? defaultArmLength_ft(cfg.phases, cfg.deadEnd);
      markProvenance(cfg, `crossarms.${i}.length_ft`, c.length_ft !== undefined ? source : "default");
      const qty = c.insulatorQty ?? (phaseCount(cfg.phases) + (cfg.neutral ? 1 : 0));
      const spacing = c.phaseSpacing_in ?? defaultPhaseSpacing_in(cfg.phases, cfg.deadEnd);
      markProvenance(cfg, `crossarms.${i}.phaseSpacing_in`, c.phaseSpacing_in !== undefined ? source : "default");
      const h = c.heightFromTop_ft ?? 1.5;
      markProvenance(cfg, `crossarms.${i}.heightFromTop_ft`, c.heightFromTop_ft !== undefined ? source : "default");
      markProvenance(cfg, `crossarms.${i}.thickness_in`, c.thickness_in !== undefined ? source : "default");
      return {
        id: uid(),
        armType,
        length_ft: length,
        thickness_in: c.thickness_in ?? 4.75,
        material: c.material ?? "Wood",
        heightFromTop_ft: h,
        mountSide: (c.mountSide ?? "front") as MountSide,
        rotation_deg: c.rotation_deg ?? 0,
        insulatorQty: qty,
        phaseSpacing_in: spacing,
        role: i === 0 ? "primary" : "secondary",
      };
    });
  }

  // ---- insulators ----------------------------------------------------------
  if (ex.insulators.length) {
    cfg.insulators = ex.insulators.map((ins, i): InsulatorConfig => {
      const type = ins.type ?? defaultInsulatorType(cfg.deadEnd);
      markProvenance(cfg, `insulators.${i}.type`, ins.type ? source : "default");
      const spec = findInsulatorSpec(type);
      const arm = ins.crossarmIndex !== undefined ? cfg.crossarms[ins.crossarmIndex] : cfg.crossarms[0];
      const mount = ins.mount ?? (arm ? "crossarm" : "pole-side");
      const dims = {
        height_in: ins.height_in ?? spec?.geometry.height_in,
        diameter_in: ins.diameter_in ?? spec?.geometry.diameter_in,
      };
      markProvenance(cfg, `insulators.${i}.dimensions`, ins.height_in !== undefined ? source : "default");
      return {
        id: uid(),
        type,
        crossarmId: mount === "crossarm" ? arm?.id : undefined,
        slot: ins.slot ?? i,
        mount,
        mountSide: (ins.mountSide ?? arm?.mountSide ?? "front") as MountSide,
        heightFromTop_ft: ins.heightFromTop_ft ?? arm?.heightFromTop_ft ?? 1.5,
        phase: (ins.phase ?? PHASE_LETTERS[i] ?? "A").toUpperCase(),
        orientation: ins.orientation ?? (cfg.deadEnd === "none" ? "vertical" : "horizontal"),
        rotation_deg: arm?.rotation_deg ?? 0,
        tilt_deg: 0,
        flipped: ins.flipped ?? cfg.deadEnd === "left",
        deadEnd: ins.deadEnd ?? cfg.deadEnd !== "none",
        ...dims,
      };
    });
  }

  // Nothing framed at all: fall back to rule-based framing so the user gets an
  // editable starting point, and say so plainly.
  if (!cfg.crossarms.length && !cfg.insulators.length) {
    const framing = buildFraming({ phases: cfg.phases, neutral: cfg.neutral, deadEnd: cfg.deadEnd });
    cfg.crossarms = framing.crossarms;
    cfg.insulators = framing.insulators;
    markProvenance(cfg, "framing", "default");
    cfg.notes.push("No framing details were readable — standard framing for the selected phase configuration was applied and can be edited.");
  }

  // ---- equipment -----------------------------------------------------------
  cfg.equipment = ex.equipment.map((e, i): EquipmentConfig => {
    const d = EQUIPMENT_DEFAULTS[e.kind] ?? { name: e.kind, heightFromTop_ft: 5, props: {} };
    const props: Record<string, string | number> = { ...d.props };
    if (e.kva !== undefined) props.kva = e.kva;
    if (e.rating_A !== undefined) props.rating_A = e.rating_A;
    if (e.voltage_kV !== undefined) props.voltage_kV = e.voltage_kV;
    if (e.width_in !== undefined) props.width_in = e.width_in;
    if (e.height_in !== undefined) props.height_in = e.height_in;
    if (e.depth_in !== undefined) props.depth_in = e.depth_in;
    if (e.notes) props.notes = e.notes;
    markProvenance(cfg, `equipment.${i}.heightFromTop_ft`, e.heightFromTop_ft !== undefined ? source : "default");
    markProvenance(cfg, `equipment.${i}.dimensions`, e.height_in !== undefined ? source : "default");
    return {
      id: uid(),
      kind: e.kind as AttachmentKind,
      name: e.name ?? d.name,
      heightFromTop_ft: e.heightFromTop_ft ?? d.heightFromTop_ft,
      mountSide: (e.mountSide ?? "front") as MountSide,
      rotation_deg: e.rotation_deg ?? 0,
      props,
    };
  });

  return cfg;
}

/** Fields the user should look at before generating, in display order. */
export function undetectedSummary(cfg: PoleAssemblyConfig): string[] {
  const pretty: Record<string, string> = {
    label: "Pole label",
    type: "Pole material",
    height_ft: "Pole height",
    poleClass: "Pole class",
    species: "Wood species",
    groundEmbed_ft: "Setting depth",
    phases: "Phase configuration",
    neutral: "Neutral present",
    deadEnd: "Dead-end arrangement",
    framing: "Crossarm & insulator framing",
  };
  return cfg.undetected.map((f) => pretty[f] ?? f);
}
