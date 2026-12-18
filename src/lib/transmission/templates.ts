// Parametric transmission-tower / pole template engine.
//
// Given a template id and a set of engineering parameters, `buildTransmissionPole`
// produces a fully populated PoleState — cross-arms, suspension/strain insulators,
// bundled conductors, shield wire, and OPGW — so the resulting object flows
// unchanged through the app's 3D scene, profile sheet, and every exporter
// (DXF / DWG / SHP / KMZ). The template is the *recipe*; the produced PoleState
// is the fully editable engineering object.

import type { Attachment, ConductorClass, PoleState, PoleType } from "@/components/pole-designer/types";
import { conductorColor } from "@/lib/conductors";

export type TransmissionTemplateId =
  | "wood-h-frame-115"
  | "steel-lattice-single-115"
  | "steel-lattice-double-230"
  | "steel-lattice-double-500"
  | "steel-monopole-230"
  | "improved-appearance-230"
  | "distribution-tangent"
  | "distribution-dead-end";

export type InsulatorKind = "suspension" | "strain" | "pin" | "post";

export interface TransmissionParams {
  height_ft: number;
  baseWidth_ft: number;
  foundationHeight_ft: number;
  circuits: 1 | 2;
  voltage_kV: number;
  poleType: PoleType;
  crossArmLength_ft: number;
  crossArmElevation_ft: number;    // AGL height of the top arm
  crossArmSpacing_ft: number;      // vertical spacing between arms in multi-arm config
  insulatorKind: InsulatorKind;
  insulatorLength_ft: number;
  conductorsPerPhase: number;      // 1 = single, 2 = twin, 3 = triple, 4 = quad
  bundleSpacing_in: number;
  conductorSize: string;
  shieldWire: boolean;
  shieldWirePosition_ft: number;   // AGL, measured from ground
  opgw: boolean;
  opgwPosition_ft: number;
  vibrationDampers: boolean;
  aviationMarkers: boolean;
}

export interface TransmissionTemplate {
  id: TransmissionTemplateId;
  name: string;
  category: "transmission" | "distribution";
  description: string;
  defaults: TransmissionParams;
}

const T = (o: Partial<TransmissionParams>): TransmissionParams => ({
  height_ft: 70, baseWidth_ft: 8, foundationHeight_ft: 8,
  circuits: 1, voltage_kV: 115, poleType: "wood",
  crossArmLength_ft: 12, crossArmElevation_ft: 60, crossArmSpacing_ft: 8,
  insulatorKind: "suspension", insulatorLength_ft: 4,
  conductorsPerPhase: 1, bundleSpacing_in: 18, conductorSize: "336 ACSR",
  shieldWire: true, shieldWirePosition_ft: 70,
  opgw: false, opgwPosition_ft: 68,
  vibrationDampers: false, aviationMarkers: false,
  ...o,
});

export const TRANSMISSION_TEMPLATES: TransmissionTemplate[] = [
  { id: "wood-h-frame-115", name: "115 kV Wood H-Frame", category: "transmission",
    description: "Two wooden poles joined by a horizontal cross-arm. Avg height 65 ft, span 750 ft.",
    defaults: T({ poleType: "wood", height_ft: 65, voltage_kV: 115, crossArmLength_ft: 24, crossArmElevation_ft: 58, shieldWirePosition_ft: 65 }) },
  { id: "steel-lattice-single-115", name: "115 kV Steel Lattice · Single Circuit", category: "transmission",
    description: "Lattice tower, single circuit horizontal. Avg height 75 ft, span 1150 ft.",
    defaults: T({ poleType: "steel", height_ft: 75, voltage_kV: 115, crossArmLength_ft: 20, crossArmElevation_ft: 68, baseWidth_ft: 14 }) },
  { id: "steel-lattice-double-230", name: "230 kV Steel Lattice · Double Circuit", category: "transmission",
    description: "Vertical double-circuit lattice tower. Avg height 85 ft, span 1150 ft.",
    defaults: T({ poleType: "steel", height_ft: 85, voltage_kV: 230, circuits: 2, crossArmLength_ft: 16, crossArmElevation_ft: 78, crossArmSpacing_ft: 12, conductorSize: "795 ACSR" }) },
  { id: "steel-lattice-double-500", name: "500 kV Steel Lattice · Double Circuit", category: "transmission",
    description: "Extra-high-voltage double-circuit lattice tower. Avg height 135 ft, span 1150 ft.",
    defaults: T({ poleType: "steel", height_ft: 135, voltage_kV: 500, circuits: 2, crossArmLength_ft: 26, crossArmElevation_ft: 125, crossArmSpacing_ft: 18, baseWidth_ft: 28, insulatorLength_ft: 12, conductorsPerPhase: 3, bundleSpacing_in: 18, conductorSize: "795 ACSR", opgw: true, opgwPosition_ft: 130, aviationMarkers: true }) },
  { id: "steel-monopole-230", name: "230 kV Steel Monopole", category: "transmission",
    description: "Slim tapered steel monopole with vertical circuit.",
    defaults: T({ poleType: "steel", height_ft: 90, voltage_kV: 230, crossArmLength_ft: 14, crossArmElevation_ft: 80, crossArmSpacing_ft: 10, conductorSize: "795 ACSR", opgw: true, opgwPosition_ft: 88 }) },
  { id: "improved-appearance-230", name: "230 kV Improved Appearance", category: "transmission",
    description: "Aesthetic steel-pole tangent structure with davit-arms.",
    defaults: T({ poleType: "steel", height_ft: 80, voltage_kV: 230, crossArmLength_ft: 18, crossArmElevation_ft: 72, crossArmSpacing_ft: 10 }) },
  { id: "distribution-tangent", name: "Distribution Tangent (12.47 kV)", category: "distribution",
    description: "Wood distribution pole, tangent cross-arm with 3 pin insulators.",
    defaults: T({ poleType: "wood", height_ft: 40, voltage_kV: 12.47, crossArmLength_ft: 8, crossArmElevation_ft: 38, insulatorKind: "pin", insulatorLength_ft: 1, conductorSize: "336 ACSR", shieldWire: false, foundationHeight_ft: 6 }) },
  { id: "distribution-dead-end", name: "Distribution Dead-End (12.47 kV)", category: "distribution",
    description: "Wood distribution pole with strain insulators for dead-end.",
    defaults: T({ poleType: "wood", height_ft: 45, voltage_kV: 12.47, crossArmLength_ft: 10, crossArmElevation_ft: 43, insulatorKind: "strain", insulatorLength_ft: 2, conductorSize: "477 ACSR", shieldWire: false, foundationHeight_ft: 6 }) },
];

export function getTemplate(id: TransmissionTemplateId): TransmissionTemplate {
  return TRANSMISSION_TEMPLATES.find((t) => t.id === id) ?? TRANSMISSION_TEMPLATES[0];
}

let seq = 0;
const localId = (p: string) => `${p}-${Date.now().toString(36)}-${(++seq).toString(36)}`;

function conductorClassForVoltage(v: number): ConductorClass {
  if (v >= 69) return "transmission";
  if (v >= 1) return "primary";
  return "secondary";
}

/** Build a fully-populated pole from a transmission template + parameters.
 *  Returns a PoleState that plugs directly into the pole-designer state; every
 *  attachment is an individually-editable engineering object. */
export function buildTransmissionPole(
  templateId: TransmissionTemplateId,
  params: TransmissionParams,
  opts: { label: string; layoutX_ft: number; gpsLat?: number; gpsLng?: number },
): PoleState {
  const t = getTemplate(templateId);
  const p: PoleState = {
    id: localId("pole"),
    label: opts.label,
    type: params.poleType,
    height_ft: params.height_ft,
    poleClass: params.poleType === "steel" ? "Steel Lattice" : "Class 2",
    species: params.poleType === "wood" ? "DF" : "-",
    groundEmbed_ft: params.foundationHeight_ft,
    layoutX_ft: opts.layoutX_ft,
    gpsLat: opts.gpsLat, gpsLng: opts.gpsLng,
    attachments: [],
  };

  const attach: Attachment[] = [];
  const cclass = conductorClassForVoltage(params.voltage_kV);
  const perArmPhases = 3;             // A B C
  const numArms = params.circuits === 2 ? 2 : 1;
  const topArmFromTop = Math.max(1, params.height_ft - params.crossArmElevation_ft);

  for (let arm = 0; arm < numArms; arm++) {
    const armHeightFromTop = topArmFromTop + arm * params.crossArmSpacing_ft;
    const armId = localId("arm");
    attach.push({
      id: armId,
      kind: "crossarm",
      name: `${params.crossArmLength_ft} ft ${t.category === "transmission" ? "Transmission" : "Tangent"} Arm ${arm + 1}`,
      heightFromTop: armHeightFromTop,
      rotation_deg: 0, tilt_deg: 0, mountingAngle_deg: 0,
      props: {
        size_ft: params.crossArmLength_ft,
        thickness_in: params.poleType === "steel" ? 8 : 5,
        material: params.poleType === "steel" ? "Steel" : "Wood",
        mountSide: "front",
        insulatorQty: perArmPhases,
        phaseSpacing_in: Math.round((params.crossArmLength_ft * 12) / (perArmPhases + 1)),
        armType: templateId.includes("dead-end") ? "Dead-End" : "Tangent",
        circuit: arm + 1,
        template: templateId,
      },
    });

    for (let ph = 0; ph < perArmPhases; ph++) {
      const phaseLetter = (["A", "B", "C"] as const)[ph];
      const insId = localId("ins");
      const isStrain = params.insulatorKind === "strain" || templateId.includes("dead-end");
      attach.push({
        id: insId,
        kind: "insulator",
        name: `${params.insulatorKind === "suspension" ? "Suspension" : params.insulatorKind === "strain" ? "Strain" : params.insulatorKind === "post" ? "Post" : "Pin"} Insulator · ${phaseLetter}${arm + 1}`,
        heightFromTop: armHeightFromTop + params.insulatorLength_ft,
        rotation_deg: 0, tilt_deg: isStrain ? 90 : 0, mountingAngle_deg: 0,
        props: {
          type: params.insulatorKind === "suspension" ? "Suspension Insulator"
            : params.insulatorKind === "strain" ? "Strain Insulator"
            : params.insulatorKind === "post" ? "Pole Top Insulator"
            : "Pin Insulator",
          material: params.voltage_kV >= 69 ? "Glass" : "Porcelain",
          voltageRating_kV: Math.max(15, Math.ceil(params.voltage_kV * 1.15)),
          length_ft: params.insulatorLength_ft,
          mount: "crossarm", crossarmId: armId, slot: ph,
          mountSide: "front", phase: phaseLetter,
          circuit: arm + 1,
        },
      });

      // Bundle conductors on that phase
      for (let b = 0; b < params.conductorsPerPhase; b++) {
        attach.push({
          id: localId("cond"),
          kind: "conductor",
          name: `${params.conductorSize} · ${phaseLetter}${arm + 1}${params.conductorsPerPhase > 1 ? `-${b + 1}` : ""}`,
          heightFromTop: armHeightFromTop + params.insulatorLength_ft + 0.1,
          rotation_deg: 0, tilt_deg: 0, mountingAngle_deg: 0,
          props: {
            class: cclass, size: params.conductorSize, phase: phaseLetter,
            sag_ft: params.voltage_kV >= 230 ? 12 : params.voltage_kV >= 69 ? 6 : 1.5,
            tension_lb: params.voltage_kV >= 230 ? 6000 : 3000,
            span_ft: params.voltage_kV >= 230 ? 1150 : 400,
            color: conductorColor(params.conductorSize),
            fromRef: "", toRef: "",
            distanceBelowTop_ft: armHeightFromTop + params.insulatorLength_ft,
            voltage_kV: params.voltage_kV,
            approxHeight: params.crossArmElevation_ft - arm * params.crossArmSpacing_ft,
            circuit: arm + 1,
            bundleIndex: b + 1, bundleCount: params.conductorsPerPhase,
            bundleSpacing_in: params.bundleSpacing_in,
            vibrationDamper: params.vibrationDampers ? "yes" : "no",
            spacer: params.conductorsPerPhase > 1 ? "yes" : "no",
          },
        });
      }
    }
  }

  // Shield wire (earth wire) — modelled as a groundwire attachment with role="shield".
  if (params.shieldWire) {
    attach.push({
      id: localId("sw"),
      kind: "groundwire",
      name: "Shield Wire (Earth)",
      heightFromTop: Math.max(0, params.height_ft - params.shieldWirePosition_ft),
      rotation_deg: 0, tilt_deg: 0, mountingAngle_deg: 0,
      props: {
        size: "3/8\" EHS", mountSide: "front",
        role: "shield", elevation_ft: params.shieldWirePosition_ft,
        aviationMarker: params.aviationMarkers ? "yes" : "no",
      },
    });
  }

  // OPGW / communication — modelled as a conductor with class="communication".
  if (params.opgw) {
    attach.push({
      id: localId("opgw"),
      kind: "conductor",
      name: "OPGW · Communication",
      heightFromTop: Math.max(0, params.height_ft - params.opgwPosition_ft),
      rotation_deg: 0, tilt_deg: 0, mountingAngle_deg: 0,
      props: {
        class: "communication" as ConductorClass, size: "OPGW-48F",
        phase: "N", sag_ft: 8, tension_lb: 2500, span_ft: 1150,
        color: "#facc15", fromRef: "", toRef: "",
        distanceBelowTop_ft: Math.max(0, params.height_ft - params.opgwPosition_ft),
        voltage_kV: 0, approxHeight: params.opgwPosition_ft, role: "opgw",
      },
    });
  }

  // Pole identification tag.
  attach.push({
    id: localId("tag"), kind: "poletag", name: "Structure Tag",
    heightFromTop: Math.min(15, params.height_ft * 0.2),
    rotation_deg: 0, tilt_deg: 0, mountingAngle_deg: 0,
    props: { text: opts.label, mountSide: "front", template: templateId },
  });

  p.attachments = attach;
  return p;
}
