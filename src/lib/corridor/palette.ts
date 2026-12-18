/**
 * Smart Corridor Attribute Palette: structured pole & equipment template schema,
 * material-filtered catalogs, validation, saved templates, and deep-copy pole instantiation.
 */
import { applyGuyPatch, guySize } from "@/lib/pole-assembly/guy-anchor";
import { aboveGroundHeight, automaticEmbeddedLength } from "@/components/pole-designer/types";
import type { CorridorPole, CorridorPoleUnit, CorridorUnitCrossarm, CorridorUnitInsulator, CorridorUnitConductor, CorridorUnitDevice, CorridorUnitGuy } from "./engine";

export type CorridorPoleType = "distribution" | "transmission" | "sub-transmission";
export type CorridorPoleMaterial = "wood" | "steel" | "concrete" | "fiberglass";
export type PoleStatus = "proposed" | "existing";
export type PhaseConfiguration = "3-Phase" | "2-Phase" | "1-Phase";

export type EquipmentGroupId = "support" | "insulation" | "conductors" | "devices" | "telecom";

export type EquipmentItemKey =
  | "crossarms"
  | "braces"
  | "guyWires"
  | "anchors"
  | "insulatorPin"
  | "insulatorPost"
  | "insulatorSuspension"
  | "insulatorDeadend"
  | "conductorPhase"
  | "conductorNeutral"
  | "conductorStatic"
  | "conductorSecondary"
  | "conductorService"
  | "transformer"
  | "fuseCutout"
  | "switchDevice"
  | "recloser"
  | "arrester"
  | "capacitor"
  | "streetLight"
  | "telecom"
  | "riser"
  | "grounding";

export interface EquipmentPropertySet {
  owner: string;
  status: PoleStatus;
  catalogCode: string;
  notes: string;
}

export interface PaletteEquipmentConfig {
  enabled: boolean;
  attributes: Record<string, string | number>;
  propertySet: EquipmentPropertySet;
}

export interface PolePropertySet {
  idPrefix: string;
  owner: string;
  voltageClass: string;
  framingStandard: string;
  phaseConfig: PhaseConfiguration;
  neutralGroundWire: string;
  status: PoleStatus;
  installDate: string;
  notes: string;
  customFields: { key: string; value: string }[];
}

export interface CorridorAttributePalette {
  id: string;
  name: string;
  catalogVersion?: number;
  poleCatalogId?: string;
  unitCode?: string;
  poleType: CorridorPoleType;
  material: CorridorPoleMaterial;
  speciesOrGrade: string;
  height_ft: number;
  poleClass: string;
  embedment_ft: number;
  propertySet: PolePropertySet;
  equipment: Record<EquipmentItemKey, PaletteEquipmentConfig>;
}

export interface EquipmentFieldDef {
  key: string;
  label: string;
  type: "text" | "number" | "select";
  options?: string[];
  step?: number;
  min?: number;
}

export interface EquipmentMeta {
  key: EquipmentItemKey;
  group: EquipmentGroupId;
  label: string;
  fields: EquipmentFieldDef[];
  defaults: Record<string, string | number>;
}

export const EQUIPMENT_GROUPS: { id: EquipmentGroupId; label: string }[] = [
  { id: "support", label: "Support" },
  { id: "insulation", label: "Insulation" },
  { id: "conductors", label: "Conductors" },
  { id: "devices", label: "Devices" },
  { id: "telecom", label: "Telecom / Other" },
];

import { ASSEMBLY_UNITS, findAssemblyUnit, propsForUnit } from "@/components/pole-designer/insulators";
import { attachmentsForUnit } from "@/lib/unit-placement";
import { libraryPatch } from "@/lib/plscadd/attributes";
import { loadCatalog } from "@/lib/plscadd/library-catalog";
import { localAnchor } from "@/lib/exporters/scene-geometry";
import type { Attachment, PoleState } from "@/components/pole-designer/types";
import { catalogEntry, catalogIdentity, equipmentChoices, poleChoices, poleFields } from "./catalog";
const EQUIPMENT_FIELDS: EquipmentMeta[] = [
  // Support
  {
    key: "crossarms", group: "support", label: "Crossarms",
    fields: [
      { key: "type", label: "Type", type: "select" },
      { key: "length_ft", label: "Length (ft)", type: "number", step: 0.5, min: 2 },
      { key: "material", label: "Material", type: "select" },
      { key: "positionUnit", label: "Position Unit", type: "select" },
      { key: "positionFromTop", label: "Pos. from Top", type: "number", step: 0.25, min: 0 },
      { key: "quantity", label: "Quantity", type: "number", step: 1, min: 1 },
    ],
    defaults: {},
  },
  {
    key: "braces", group: "support", label: "Braces",
    fields: [
      { key: "type", label: "Brace Type", type: "select" },
      { key: "length_in", label: "Length (in)", type: "number", step: 2, min: 18 },
      { key: "positionFromTop", label: "Pos. from Top (ft)", type: "number", step: 0.5, min: 0.5 },
    ],
    defaults: {},
  },
  {
    key: "guyWires", group: "support", label: "Guy Wires",
    fields: [
      { key: "size", label: "Strand Size", type: "select" },
      { key: "lead_ft", label: "Lead (ft)", type: "number", step: 1, min: 4 },
      { key: "positionFromTop", label: "Attach from Top (ft)", type: "number", step: 0.5, min: 0.5 },
      { key: "direction_deg", label: "Azimuth (deg)", type: "number", step: 5, min: 0 },
    ],
    defaults: {},
  },
  {
    key: "anchors", group: "support", label: "Anchors",
    fields: [
      { key: "type", label: "Anchor Type", type: "select" },
      { key: "holdingCapacity_lb", label: "Capacity (lb)", type: "number", step: 500, min: 1000 },
      { key: "lead_ft", label: "Lead (ft)", type: "number", step: 1, min: 4 },
    ],
    defaults: {},
  },
  // Insulation
  {
    key: "insulatorPin", group: "insulation", label: "Pin Insulators",
    fields: [
      { key: "type", label: "Type", type: "select" },
      { key: "voltageClass", label: "Voltage Class", type: "select" },
      { key: "quantity", label: "Quantity", type: "number", step: 1, min: 1 },
      { key: "positionFromTop", label: "Pos. from Top (ft)", type: "number", step: 0.25, min: 0 },
    ],
    defaults: {},
  },
  {
    key: "insulatorPost", group: "insulation", label: "Post Insulators",
    fields: [
      { key: "type", label: "Type", type: "select" },
      { key: "voltageClass", label: "Voltage Class", type: "select" },
      { key: "quantity", label: "Quantity", type: "number", step: 1, min: 1 },
      { key: "positionFromTop", label: "Pos. from Top (ft)", type: "number", step: 0.5, min: 0 },
    ],
    defaults: {},
  },
  {
    key: "insulatorSuspension", group: "insulation", label: "Suspension Insulators",
    fields: [
      { key: "type", label: "Type", type: "select" },
      { key: "voltageClass", label: "Voltage Class", type: "select" },
      { key: "quantity", label: "Quantity", type: "number", step: 1, min: 1 },
      { key: "positionFromTop", label: "Pos. from Top (ft)", type: "number", step: 0.5, min: 0 },
    ],
    defaults: {},
  },
  {
    key: "insulatorDeadend", group: "insulation", label: "Deadend Insulators",
    fields: [
      { key: "type", label: "Type", type: "select" },
      { key: "voltageClass", label: "Voltage Class", type: "select" },
      { key: "quantity", label: "Quantity", type: "number", step: 1, min: 1 },
      { key: "positionFromTop", label: "Pos. from Top (ft)", type: "number", step: 0.25, min: 0 },
    ],
    defaults: {},
  },
  // Conductors
  {
    key: "conductorPhase", group: "conductors", label: "Phase Conductors",
    fields: [
      { key: "size", label: "Type / Size", type: "select" },
      { key: "stranding", label: "Stranding", type: "text" },
      { key: "phases", label: "Phases", type: "select" },
      { key: "ratedTension_lb", label: "Design Tension (lb)", type: "number", step: 100, min: 100 },
      { key: "positionFromTop", label: "Pos. from Top (ft)", type: "number", step: 0.25, min: 0 },
    ],
    defaults: {},
  },
  {
    key: "conductorNeutral", group: "conductors", label: "Neutral Wire",
    fields: [
      { key: "size", label: "Type / Size", type: "select" },
      { key: "stranding", label: "Stranding", type: "text" },
      { key: "ratedTension_lb", label: "Design Tension (lb)", type: "number", step: 50, min: 100 },
      { key: "positionFromTop", label: "Pos. from Top (ft)", type: "number", step: 0.5, min: 1 },
    ],
    defaults: {},
  },
  {
    key: "conductorStatic", group: "conductors", label: "Static / OPGW",
    fields: [
      { key: "size", label: "Type / Size", type: "select" },
      { key: "stranding", label: "Stranding", type: "text" },
      { key: "ratedTension_lb", label: "Design Tension (lb)", type: "number", step: 100, min: 100 },
      { key: "positionFromTop", label: "Pos. from Top (ft)", type: "number", step: 0.25, min: 0 },
    ],
    defaults: {},
  },
  {
    key: "conductorSecondary", group: "conductors", label: "Secondary",
    fields: [
      { key: "size", label: "Type / Size", type: "select" },
      { key: "stranding", label: "Stranding", type: "text" },
      { key: "ratedTension_lb", label: "Design Tension (lb)", type: "number", step: 50, min: 50 },
      { key: "positionFromTop", label: "Pos. from Top (ft)", type: "number", step: 0.5, min: 2 },
    ],
    defaults: {},
  },
  {
    key: "conductorService", group: "conductors", label: "Service Drop",
    fields: [
      { key: "size", label: "Type / Size", type: "select" },
      { key: "ratedTension_lb", label: "Design Tension (lb)", type: "number", step: 25, min: 25 },
      { key: "positionFromTop", label: "Pos. from Top (ft)", type: "number", step: 0.5, min: 2 },
    ],
    defaults: {},
  },
  // Devices
  {
    key: "transformer", group: "devices", label: "Transformers",
    fields: [
      { key: "kVA", label: "Rating (kVA)", type: "number", step: 5, min: 5 },
      { key: "phase", label: "Phase", type: "select" },
      { key: "voltage", label: "Voltage", type: "select" },
      { key: "mountingHeight_ft", label: "Pos. from Top (ft)", type: "number", step: 0.5, min: 2 },
    ],
    defaults: {},
  },
  {
    key: "fuseCutout", group: "devices", label: "Fuses / Cutouts",
    fields: [
      { key: "rating_A", label: "Rating (A)", type: "number", step: 10, min: 10 },
      { key: "voltageClass", label: "Voltage Class", type: "select" },
      { key: "mountingHeight_ft", label: "Pos. from Top (ft)", type: "number", step: 0.5, min: 1 },
    ],
    defaults: {},
  },
  {
    key: "switchDevice", group: "devices", label: "Switches",
    fields: [
      { key: "type", label: "Switch Type", type: "select" },
      { key: "rating_A", label: "Rating (A)", type: "number", step: 100, min: 100 },
      { key: "mountingHeight_ft", label: "Pos. from Top (ft)", type: "number", step: 0.5, min: 1 },
    ],
    defaults: {},
  },
  {
    key: "recloser", group: "devices", label: "Reclosers",
    fields: [
      { key: "type", label: "Recloser Type", type: "select" },
      { key: "rating_A", label: "Rating (A)", type: "number", step: 100, min: 100 },
      { key: "mountingHeight_ft", label: "Pos. from Top (ft)", type: "number", step: 0.5, min: 2 },
    ],
    defaults: {},
  },
  {
    key: "arrester", group: "devices", label: "Arresters",
    fields: [
      { key: "type", label: "Type", type: "select" },
      { key: "quantity", label: "Quantity", type: "number", step: 1, min: 1 },
      { key: "mountingHeight_ft", label: "Pos. from Top (ft)", type: "number", step: 0.5, min: 1 },
    ],
    defaults: {},
  },
  {
    key: "capacitor", group: "devices", label: "Capacitors",
    fields: [
      { key: "kVAR", label: "Rating (kVAR)", type: "number", step: 150, min: 50 },
      { key: "control", label: "Control", type: "select" },
      { key: "mountingHeight_ft", label: "Pos. from Top (ft)", type: "number", step: 0.5, min: 2 },
    ],
    defaults: {},
  },
  {
    key: "streetLight", group: "devices", label: "Street Lights",
    fields: [
      { key: "luminaire", label: "Luminaire", type: "select" },
      { key: "bracket_ft", label: "Arm Length (ft)", type: "number", step: 1, min: 2 },
      { key: "mountingHeight_ft", label: "Pos. from Top (ft)", type: "number", step: 0.5, min: 2 },
    ],
    defaults: {},
  },
  // Telecom / Other
  {
    key: "telecom", group: "telecom", label: "Communication Attachments",
    fields: [
      { key: "carrier", label: "Carrier / Type", type: "select" },
      { key: "mountingHeight_ft", label: "Pos. from Top (ft)", type: "number", step: 0.5, min: 4 },
    ],
    defaults: {},
  },
  {
    key: "riser", group: "telecom", label: "Risers",
    fields: [
      { key: "conduit_in", label: "Conduit Dia (in)", type: "number", step: 0.5, min: 1 },
      { key: "material", label: "Material", type: "select" },
      { key: "mountingHeight_ft", label: "Top Terminus (ft)", type: "number", step: 0.5, min: 2 },
    ],
    defaults: {},
  },
  {
    key: "grounding", group: "telecom", label: "Grounding",
    fields: [
      { key: "type", label: "Ground Type", type: "select" },
      { key: "wireSize", label: "Ground Lead", type: "select" },
    ],
    defaults: {},
  },
];


export function getEquipmentCatalog(): EquipmentMeta[] {
  return EQUIPMENT_FIELDS.map(meta => ({ ...meta, fields: meta.fields.map(f => ({ ...f, ...(f.type === "select" && ["type", "size", "luminaire", "carrier"].includes(f.key) ? { options: equipmentChoices(meta.key).map(c => c.label) } : {}) })) }));
}
export function equipmentMetaByKey(key: EquipmentItemKey): EquipmentMeta {
  const meta = getEquipmentCatalog().find(m => m.key === key);
  if (!meta) throw new Error(`Unknown equipment group: ${key}`);
  return meta;
}
export const VOLTAGE_CLASSES: string[] = [];
export function speciesForMaterial(material: CorridorPoleMaterial): string[] { return [...new Set(poleChoices(material).map(p => String(libraryPatch(p.entry)["species"] ?? "")).filter(Boolean))]; }
export function classesForMaterial(material: CorridorPoleMaterial): string[] { return [...new Set(poleChoices(material).map(p => String(libraryPatch(p.entry)["poleClass"] ?? "")).filter(Boolean))]; }
export function heightsForTypeAndMaterial(_type: CorridorPoleType, material: CorridorPoleMaterial): number[] { return [...new Set(poleChoices(material).map(p => Number(libraryPatch(p.entry)["height_ft"])).filter(h => Number.isFinite(h) && h > 0))]; }
export function selectEquipment(p: CorridorAttributePalette, key: EquipmentItemKey, id: string): CorridorAttributePalette {
  const choice = equipmentChoices(key).find(c => c.id === id);
  const old = p.equipment[key];
  return { ...p, equipment: { ...p.equipment, [key]: { ...old, attributes: key === "guyWires" ? applyGuyPatch(old.attributes, choice?.attributes ?? {}) : { ...old.attributes, ...(choice?.attributes ?? {}), ...(key.startsWith("conductor") && choice ? { size: choice.id } : {}) }, propertySet: { ...old.propertySet, catalogCode: id } } } };
}
export function selectPalettePole(p: CorridorAttributePalette, id: string): CorridorAttributePalette {
  const fields = poleFields(id);
  return fields ? { ...p, poleCatalogId: id, height_ft: fields.height_ft, poleClass: fields.poleClass, speciesOrGrade: fields.speciesOrGrade, embedment_ft: fields.embedment_ft } : { ...p, poleCatalogId: id };
}
export function createDefaultPalette(): CorridorAttributePalette {
  const equipment = {} as Record<EquipmentItemKey, PaletteEquipmentConfig>;
  for (const meta of EQUIPMENT_FIELDS) equipment[meta.key] = { enabled: ["crossarms", "insulatorPin", "conductorPhase"].includes(meta.key), attributes: { positionFromTop: 1.5, quantity: 1 }, propertySet: { owner: "", status: "proposed", catalogCode: "", notes: "" } };
  let p: CorridorAttributePalette = { id: "catalog-selection", name: "Catalog assembly", catalogVersion: 2, poleCatalogId: "", unitCode: ASSEMBLY_UNITS[0]?.code ?? "", poleType: "distribution", material: "wood", speciesOrGrade: "", height_ft: 0, poleClass: "", embedment_ft: 0, propertySet: { idPrefix: "P-", owner: "", voltageClass: "", framingStandard: "", phaseConfig: "3-Phase", neutralGroundWire: "", status: "proposed", installDate: "", notes: "", customFields: [] }, equipment };
  const pole = poleChoices("wood")[0];
  if (pole) p = selectPalettePole(p, pole.id);
  for (const key of ["crossarms", "insulatorPin", "conductorPhase"] as EquipmentItemKey[]) {
    const choices = equipmentChoices(key);
    const unit = findAssemblyUnit(p.unitCode);
    const choice = key === "crossarms" ? choices.find(c => Number(c.attributes["size_ft"]) === unit?.crossarm_ft) ?? choices[0] : choices[0];
    if (choice) p = selectEquipment(p, key, choice.id);
  }
  return selectPaletteUnit(p, p.unitCode ?? "");
}
export function selectPaletteUnit(p: CorridorAttributePalette, code: string): CorridorAttributePalette {
  const unit = findAssemblyUnit(code); if (!unit) return { ...p, unitCode: code };
  const key: EquipmentItemKey = /Post/.test(unit.insulatorType) ? "insulatorPost" : /Suspension/.test(unit.insulatorType) ? "insulatorSuspension" : /Dead-End|Strain/.test(unit.insulatorType) ? "insulatorDeadend" : "insulatorPin";
  const eq = structuredClone(p.equipment);
  for (const k of ["insulatorPin", "insulatorPost", "insulatorSuspension", "insulatorDeadend"] as const) eq[k].enabled = k === key;
  eq.crossarms.enabled = unit.mount === "crossarm";
  let result: CorridorAttributePalette = { ...p, unitCode: code, equipment: eq };
  const choice = equipmentChoices(key).find(c => c.attributes["type"] === unit.insulatorType);
  if (choice) result = selectEquipment(result, key, choice.id);
  const arm = equipmentChoices("crossarms").find(c => Number(c.attributes["size_ft"]) === unit.crossarm_ft);
  if (arm) result = selectEquipment(result, "crossarms", arm.id);
  return result;
}
// Templates are existing catalog units, not a second list of invented framing data.
export function catalogPaletteTemplates(): CorridorAttributePalette[] { return ASSEMBLY_UNITS.map(u => ({ ...selectPaletteUnit(createDefaultPalette(), u.code), id: u.code, name: `${u.code} · ${u.description}` })); }
export function deepClonePalette(p: CorridorAttributePalette): CorridorAttributePalette { return structuredClone(p); }
export function validatePalette(p: CorridorAttributePalette): { valid: boolean; errors: string[] } {
  const errors: string[] = [];
  const entry = catalogEntry(p.poleCatalogId ?? "");
  if (!entry || !poleChoices(p.material).some(c => c.id === p.poleCatalogId)) errors.push("Pole: Not in catalog. Select a valid catalog pole.");
  if (!findAssemblyUnit(p.unitCode)) errors.push("Unit: Not in catalog. Select a valid assembly unit.");
  const unit = findAssemblyUnit(p.unitCode);
  const hasInsulators = [p.equipment.insulatorPin, p.equipment.insulatorPost, p.equipment.insulatorSuspension, p.equipment.insulatorDeadend].some(c => c.enabled);
  if (unit?.mount === "crossarm" && hasInsulators && !p.equipment.crossarms.enabled) errors.push("Selected unit requires its parent crossarm.");
  if (p.equipment.conductorPhase.enabled && !hasInsulators) errors.push("Phase conductors require valid insulator attachments.");
  const fields = poleFields(p.poleCatalogId ?? "");
  if (fields && (p.height_ft !== fields.height_ft || p.poleClass !== fields.poleClass || p.speciesOrGrade !== fields.speciesOrGrade)) errors.push("Height, class and species must match the selected catalog pole.");
  if (!Number.isFinite(p.height_ft) || p.height_ft <= 0) errors.push("Pole height must be positive.");
  if (!Number.isFinite(p.embedment_ft) || p.embedment_ft < 0 || p.embedment_ft >= p.height_ft) errors.push("Invalid embedment depth.");
  if (!p.propertySet.idPrefix.trim()) errors.push("Structure ID prefix is required.");
  for (const meta of EQUIPMENT_FIELDS) {
    const cfg = p.equipment[meta.key]; if (!cfg.enabled) continue;
    const choice = equipmentChoices(meta.key).find(c => c.id === cfg.propertySet.catalogCode);
    if (!choice) errors.push(`${meta.label}: Not in catalog. Select a valid catalog item.`);
    if (meta.key.startsWith("conductor") && choice && cfg.attributes["size"] !== choice.id) errors.push(`${meta.label}: size must match the selected catalog item.`);
    for (const [key, v] of Object.entries(cfg.attributes)) if (typeof v === "number" && !Number.isFinite(v)) errors.push(`${meta.label}: ${key} must be finite.`);
  }
  return { valid: errors.length === 0, errors };
}
function basePole(id: string, palette: CorridorAttributePalette, attachments: Attachment[]): PoleState {
  const entry = catalogEntry(palette.poleCatalogId ?? ""); const values = entry ? libraryPatch(entry) : {};
  return { id, label: id, type: "wood", height_ft: palette.height_ft, poleClass: palette.poleClass, species: palette.speciesOrGrade, groundEmbed_ft: palette.embedment_ft, layoutX_ft: 0, layoutZ_ft: 0, attachments, ...(typeof values["topCircumference_in"] === "number" ? { topCircumference_in: values["topCircumference_in"] } : {}), ...(typeof values["circumference6ftFromButt_in"] === "number" ? { circumference6ftFromButt_in: values["circumference6ftFromButt_in"] } : {}) };
}
/** Shared Design placement owns geometry; this adapter adds stable catalog identities and editor records. */
export function buildUnitFromPalette(poleId: string, palette: CorridorAttributePalette): CorridorPoleUnit {
  const source = attachmentsForUnit(palette.unitCode ?? "");
  const remap = new Map(source.map((a, i) => [a.id, `${poleId}-${a.kind}-${i}`]));
  const eq = palette.equipment;
  const selectedIns = eq.insulatorPin.enabled ? eq.insulatorPin : eq.insulatorPost.enabled ? eq.insulatorPost : eq.insulatorSuspension.enabled ? eq.insulatorSuspension : eq.insulatorDeadend.enabled ? eq.insulatorDeadend : null;
  const atts = source.filter(a => a.kind === "crossarm" ? eq.crossarms.enabled : a.kind === "insulator" ? !!selectedIns : true).map(a => {
    const cfg = a.kind === "crossarm" ? eq.crossarms : selectedIns;
    const choices = a.kind === "crossarm" ? equipmentChoices("crossarms") : [...equipmentChoices("insulatorPin"), ...equipmentChoices("insulatorPost"), ...equipmentChoices("insulatorSuspension"), ...equipmentChoices("insulatorDeadend")];
    const chosen = choices.find(c => c.id === cfg?.propertySet.catalogCode);
    // Unit selection controls insulator TYPE exactly as in Design; optional measured part dimensions remain explicit.
    const props: Attachment["props"] = { ...a.props, ...(chosen?.attributes ?? {}), catalogItemId: cfg?.propertySet.catalogCode ?? "", assemblyUnit: palette.unitCode ?? "" };
    if (typeof a.props["crossarmId"] === "string") props["crossarmId"] = remap.get(a.props["crossarmId"]) ?? "";
    return { ...a, id: remap.get(a.id) ?? a.id, props };
  });
  const pole = basePole(poleId, palette, atts); const agh = aboveGroundHeight(pole);
  const crossarms: CorridorUnitCrossarm[] = atts.filter(a => a.kind === "crossarm").map(a => ({ id: a.id, type: a.name, length_ft: Number(a.props["size_ft"]), material: String(a.props["material"] ?? ""), positionFromTop_ft: a.heightFromTop, propertySet: { ...eq.crossarms.propertySet } }));
  const insulators: CorridorUnitInsulator[] = atts.filter(a => a.kind === "insulator").map(a => { const anchor = localAnchor(a, agh, pole.type, atts, undefined, undefined, false, pole); return { id: a.id, type: String(a.props["type"] ?? ""), style: findAssemblyUnit(palette.unitCode)?.mount === "pole-side" ? "post" : "pin", voltageClass: palette.propertySet.voltageClass, phase: String(a.props["phase"] ?? ""), offset_ft: anchor.x, positionFromTop_ft: agh - anchor.y, ...(typeof a.props["crossarmId"] === "string" ? { crossarmId: a.props["crossarmId"] } : {}), propertySet: { ...(selectedIns?.propertySet ?? eq.insulatorPin.propertySet) } }; });
  const conductors: CorridorUnitConductor[] = [];
  if (eq.conductorPhase.enabled) for (const ins of insulators) conductors.push({ id: `${poleId}-wire-${ins.phase}`, role: "phase", phase: ins.phase, size: String(eq.conductorPhase.attributes["size"] ?? ""), stranding: String(eq.conductorPhase.attributes["stranding"] ?? ""), ratedTension_lb: Number(eq.conductorPhase.attributes["ratedTension_lb"] ?? 0), offset_ft: ins.offset_ft, positionFromTop_ft: ins.positionFromTop_ft, insulatorId: ins.id, propertySet: { ...eq.conductorPhase.propertySet } });
  for (const [key, role, phase] of [["conductorNeutral", "neutral", "N"], ["conductorStatic", "static", "SH"], ["conductorSecondary", "secondary", "SEC"], ["conductorService", "service", "SVC"]] as const) { const cfg = eq[key]; if (!cfg.enabled) continue; conductors.push({ id: `${poleId}-wire-${role}`, role, phase, size: String(cfg.attributes["size"] ?? ""), stranding: String(cfg.attributes["stranding"] ?? ""), ratedTension_lb: Number(cfg.attributes["ratedTension_lb"] ?? 0), offset_ft: 0, positionFromTop_ft: Number(cfg.attributes["positionFromTop"]), propertySet: { ...cfg.propertySet } }); }
  const equipment: CorridorUnitDevice[] = EQUIPMENT_FIELDS.filter(m => m.group === "devices" || m.group === "telecom").filter(m => eq[m.key].enabled).map(m => ({ id: `${poleId}-${m.key}`, kind: m.key, label: equipmentChoices(m.key).find(c => c.id === eq[m.key].propertySet.catalogCode)?.label ?? "Not in catalog", positionFromTop_ft: Number(eq[m.key].attributes["mountingHeight_ft"] ?? eq[m.key].attributes["positionFromTop"]), attributes: { ...eq[m.key].attributes }, propertySet: { ...eq[m.key].propertySet } }));
  const guys: CorridorUnitGuy[] = eq.guyWires.enabled ? [{ id: `${poleId}-guy`, size: guySize(eq.guyWires.attributes) || eq.guyWires.propertySet.catalogCode, attributes: { ...eq.guyWires.attributes, ...(eq.anchors.enabled ? eq.anchors.attributes : {}), hasAnchor: eq.anchors.enabled ? 1 : 0 }, ...(eq.anchors.enabled && eq.anchors.attributes["anchorType"] ? { anchorType: String(eq.anchors.attributes["anchorType"]) } : {}), lead_ft: Number(eq.guyWires.attributes["lead_ft"] ?? 0), positionFromTop_ft: Number(eq.guyWires.attributes["positionFromTop"]), direction_deg: Number(eq.guyWires.attributes["direction_deg"] ?? 0), hasAnchor: eq.anchors.enabled, propertySet: { ...eq.guyWires.propertySet } }] : [];
  for (const a of atts) if (a.kind === "crossarm") { a.props["hasBrace"] = eq.braces.enabled ? 1 : 0; if (eq.braces.enabled) a.props["braceCatalogId"] = eq.braces.propertySet.catalogCode; }
  return { crossarms, insulators, conductors, equipment, guys, designAttachments: atts };
}
export function nextPoleLabel(prefix: string, poles: CorridorPole[]): string { const clean = prefix.trim() || "P-"; let n = 1; while (poles.some(p => p.label === `${clean}${String(n).padStart(3, "0")}`)) n++; return `${clean}${String(n).padStart(3, "0")}`; }
export function templateIdFromPalette(p: CorridorAttributePalette): string { return p.poleType === "transmission" ? "trans-monopole" : "dist-tangent"; }
export function instantiatePoleFromPalette(palette: CorridorAttributePalette, coords: { lat: number; lng: number; easting: number; northing: number; crsId: string; groundElev_ft?: number | null }, poles: CorridorPole[]): CorridorPole {
  const validation = validatePalette(palette); if (!validation.valid) throw new Error(validation.errors.join(" "));
  const id = `cp-${crypto.randomUUID()}`;
  return { id, label: nextPoleLabel(palette.propertySet.idPrefix, poles), ...coords, groundElev_ft: coords.groundElev_ft ?? null, templateId: templateIdFromPalette(palette), height_ft: palette.height_ft, poleClass: palette.poleClass, rotationOffset_deg: 0, poleType: palette.poleType, material: palette.material, speciesOrGrade: palette.speciesOrGrade, embedment_ft: palette.embedment_ft, propertySet: structuredClone(palette.propertySet), catalogPoleId: palette.poleCatalogId, assemblyUnitCode: palette.unitCode, unit: buildUnitFromPalette(id, palette) };
}
const TEMPLATES_STORAGE_KEY = "polex:corridor:palette-templates:v1";
export function loadSavedPaletteTemplates(): CorridorAttributePalette[] { if (typeof window === "undefined") return []; try { const p = JSON.parse(window.localStorage.getItem(TEMPLATES_STORAGE_KEY) ?? "[]"); return Array.isArray(p) ? p : []; } catch { return []; } }
export function savePaletteTemplate(t: CorridorAttributePalette): CorridorAttributePalette[] { const next = [...loadSavedPaletteTemplates().filter(p => p.id !== t.id), deepClonePalette(t)]; if (typeof window !== "undefined") window.localStorage.setItem(TEMPLATES_STORAGE_KEY, JSON.stringify(next)); return next; }

export function changePoleUnit(pole: CorridorPole, code: string): CorridorPole {
  if (!findAssemblyUnit(code)) throw new Error("Unit: Not in catalog.");
  const palette = { ...selectPaletteUnit(createDefaultPalette(), code), unitCode: code, poleCatalogId: pole.catalogPoleId, height_ft: pole.height_ft, poleClass: pole.poleClass, speciesOrGrade: pole.speciesOrGrade ?? "", embedment_ft: pole.embedment_ft ?? automaticEmbeddedLength(pole.height_ft), ...(pole.propertySet ? { propertySet: pole.propertySet } : {}) };
  palette.equipment.crossarms.enabled = findAssemblyUnit(code)?.mount === "crossarm";
  const next = buildUnitFromPalette(pole.id, palette);
  // Preserve selected cables and non-unit assets, and remap only matching phase terminals.
  if (pole.unit) {
    next.equipment = structuredClone(pole.unit.equipment); next.guys = structuredClone(pole.unit.guys);
    next.conductors = pole.unit.conductors.map(c => { const ins = next.insulators.find(i => i.phase === c.phase); return { ...c, ...(c.role === "phase" ? { insulatorId: ins?.id, offset_ft: ins?.offset_ft ?? c.offset_ft, positionFromTop_ft: ins?.positionFromTop_ft ?? c.positionFromTop_ft } : {}) }; });
  }
  return { ...pole, assemblyUnitCode: code, unit: next };
}
