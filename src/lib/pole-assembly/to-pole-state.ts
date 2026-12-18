// ============================================================================
// PoleAssemblyConfig -> PoleState / Attachment[]
// ----------------------------------------------------------------------------
// The 3D scene, the 2D views and every exporter already consume PoleState.
// This converter is the ONLY bridge, so the config remains the single source
// of truth: change a dimension in the config and the model follows.
// ============================================================================

import type { Attachment, PoleState } from "@/components/pole-designer/types";
import { propsForType } from "@/components/pole-designer/insulators";
import type { PoleAssemblyConfig } from "./model";
import { uid } from "./model";

export function assemblyToAttachments(cfg: PoleAssemblyConfig): Attachment[] {
  const out: Attachment[] = [];

  for (const arm of cfg.crossarms) {
    out.push({
      id: arm.id,
      kind: "crossarm",
      name: `${arm.length_ft} ft ${arm.armType} Crossarm`,
      heightFromTop: arm.heightFromTop_ft,
      rotation_deg: arm.rotation_deg,
      tilt_deg: 0,
      mountingAngle_deg: 0,
      props: {
        size_ft: arm.length_ft,
        thickness_in: arm.thickness_in,
        material: arm.material,
        mountSide: arm.mountSide,
        // Insulators are explicit attachments; the arm itself draws none.
        insulatorQty: 0,
        armSlots: arm.insulatorQty,
        phaseSpacing_in: arm.phaseSpacing_in,
        armType: arm.armType,
        ...(arm.role ? { armRole: arm.role } : {}),
        _manualRotation: cfg.deadEnd === "none" ? 0 : 1,
      },
    });
  }

  for (const ins of cfg.insulators) {
    const base = propsForType(ins.type);
    out.push({
      id: ins.id,
      kind: "insulator",
      name: ins.type,
      heightFromTop: ins.heightFromTop_ft,
      rotation_deg: ins.rotation_deg,
      tilt_deg: ins.tilt_deg,
      mountingAngle_deg: 0,
      props: {
        ...base,
        type: ins.type,
        mount: ins.mount,
        mountSide: ins.mountSide,
        phase: ins.phase,
        orientation: ins.orientation,
        flipped: ins.flipped ? 1 : 0,
        deadEnd: ins.deadEnd ? 1 : 0,
        ...(ins.crossarmId ? { crossarmId: ins.crossarmId } : {}),
        ...(ins.slot !== undefined ? { slot: ins.slot } : {}),
        ...(ins.height_in ? { height_in: ins.height_in } : {}),
        ...(ins.diameter_in ? { diameter_in: ins.diameter_in } : {}),
      },
    });
  }

  for (const eq of cfg.equipment) {
    out.push({
      id: eq.id,
      kind: eq.kind,
      name: eq.name,
      heightFromTop: eq.heightFromTop_ft,
      rotation_deg: eq.rotation_deg,
      tilt_deg: 0,
      mountingAngle_deg: 0,
      props: { mountSide: eq.mountSide, ...eq.props },
    });
  }

  return out;
}

export function assemblyToPoleState(
  cfg: PoleAssemblyConfig,
  placement: { layoutX_ft: number; layoutZ_ft?: number; headingDeg?: number } = { layoutX_ft: 0 },
): PoleState {
  const pole: PoleState = {
    id: uid(),
    label: cfg.label,
    type: cfg.type,
    height_ft: cfg.height_ft,
    poleClass: cfg.poleClass,
    species: cfg.species,
    groundEmbed_ft: cfg.groundEmbed_ft,
    attachments: assemblyToAttachments(cfg),
    layoutX_ft: placement.layoutX_ft,
    layoutZ_ft: placement.layoutZ_ft ?? 0,
    headingDeg: placement.headingDeg ?? 0,
  };
  if (cfg.gpsLat != null && cfg.gpsLng != null) {
    pole.gpsLat = cfg.gpsLat;
    pole.gpsLng = cfg.gpsLng;
  }
  return pole;
}
