// Network-type presets. Picking a type after DXF upload configures the
// default layers, symbols, styles, validation rules and equipment set used by
// the rest of the import pipeline.

export type NetworkDomain = "distribution" | "transmission" | "communication";
export type NetworkStatus = "proposed" | "existing";

export type NetworkTypeId =
  | "proposed-distribution"
  | "existing-distribution"
  | "proposed-transmission"
  | "existing-transmission"
  | "proposed-communication"
  | "existing-communication";

export interface NetworkTypePreset {
  id: NetworkTypeId;
  label: string;
  domain: NetworkDomain;
  status: NetworkStatus;
  /** Layer names (case-insensitive match / prefix) that carry route lines. */
  routeLayerHints: string[];
  /** Layer names that carry structure (pole/tower) point symbols. */
  structureLayerHints: string[];
  /** Colour used for routes + poles in previews and exports. */
  color: string;
  /** Dashed preview stroke for "proposed" networks. */
  dashed: boolean;
  /** Default structure defaults applied to auto-created poles. */
  defaults: {
    height_ft: number;
    poleClass: string;
    material: "wood" | "concrete" | "steel";
    labelPrefix: string;
  };
  /** Equipment kinds allowed / expected for this network type. */
  equipment: string[];
  /** Validation rules toggled on for this network type. */
  rules: {
    maxSpan_ft: number;
    minSpan_ft: number;
    requirePoleNumber: boolean;
    requireElevation: boolean;
  };
}

export const NETWORK_TYPES: NetworkTypePreset[] = [
  {
    id: "proposed-distribution",
    label: "Proposed Distribution",
    domain: "distribution", status: "proposed",
    routeLayerHints: ["PROP_DIST", "PROPOSED", "DIST", "PRIMARY", "SECONDARY", "ROUTE"],
    structureLayerHints: ["PROP_POLE", "POLE", "STRUCTURE"],
    color: "#f59e0b", dashed: true,
    defaults: { height_ft: 40, poleClass: "Class 4", material: "wood", labelPrefix: "P" },
    equipment: ["crossarm", "insulator", "transformer", "fuse", "arrester", "streetlight", "riser", "guy", "groundwire"],
    rules: { maxSpan_ft: 350, minSpan_ft: 20, requirePoleNumber: true, requireElevation: false },
  },
  {
    id: "existing-distribution",
    label: "Existing Distribution",
    domain: "distribution", status: "existing",
    routeLayerHints: ["EXIST_DIST", "EXISTING", "DIST", "PRIMARY", "SECONDARY", "ROUTE"],
    structureLayerHints: ["EXIST_POLE", "POLE", "STRUCTURE"],
    color: "#10b981", dashed: false,
    defaults: { height_ft: 40, poleClass: "Class 4", material: "wood", labelPrefix: "E" },
    equipment: ["crossarm", "insulator", "transformer", "fuse", "arrester", "streetlight", "riser", "guy", "groundwire"],
    rules: { maxSpan_ft: 400, minSpan_ft: 15, requirePoleNumber: true, requireElevation: false },
  },
  {
    id: "proposed-transmission",
    label: "Proposed Transmission",
    domain: "transmission", status: "proposed",
    routeLayerHints: ["PROP_TRANS", "TRANSMISSION", "HV", "CENTERLINE", "ROUTE"],
    structureLayerHints: ["TOWER", "STRUCTURE", "PROP_STRUCT"],
    color: "#ef4444", dashed: true,
    defaults: { height_ft: 90, poleClass: "H1", material: "steel", labelPrefix: "T" },
    equipment: ["crossarm", "insulator", "conductor", "groundwire", "guy"],
    rules: { maxSpan_ft: 1200, minSpan_ft: 200, requirePoleNumber: true, requireElevation: true },
  },
  {
    id: "existing-transmission",
    label: "Existing Transmission",
    domain: "transmission", status: "existing",
    routeLayerHints: ["EXIST_TRANS", "TRANSMISSION", "HV", "CENTERLINE", "ROUTE"],
    structureLayerHints: ["TOWER", "STRUCTURE"],
    color: "#b91c1c", dashed: false,
    defaults: { height_ft: 90, poleClass: "H1", material: "steel", labelPrefix: "TX" },
    equipment: ["crossarm", "insulator", "conductor", "groundwire", "guy"],
    rules: { maxSpan_ft: 1500, minSpan_ft: 150, requirePoleNumber: true, requireElevation: true },
  },
  {
    id: "proposed-communication",
    label: "Proposed Communication",
    domain: "communication", status: "proposed",
    routeLayerHints: ["PROP_COMM", "FIBER", "COMM", "TELCO", "CATV", "ROUTE"],
    structureLayerHints: ["POLE", "PEDESTAL", "STRUCTURE"],
    color: "#38bdf8", dashed: true,
    defaults: { height_ft: 35, poleClass: "Class 5", material: "wood", labelPrefix: "C" },
    equipment: ["conductor", "riser", "poletag", "guy", "groundwire"],
    rules: { maxSpan_ft: 300, minSpan_ft: 15, requirePoleNumber: false, requireElevation: false },
  },
  {
    id: "existing-communication",
    label: "Existing Communication",
    domain: "communication", status: "existing",
    routeLayerHints: ["EXIST_COMM", "FIBER", "COMM", "TELCO", "CATV", "ROUTE"],
    structureLayerHints: ["POLE", "PEDESTAL", "STRUCTURE"],
    color: "#0ea5e9", dashed: false,
    defaults: { height_ft: 35, poleClass: "Class 5", material: "wood", labelPrefix: "CX" },
    equipment: ["conductor", "riser", "poletag", "guy", "groundwire"],
    rules: { maxSpan_ft: 350, minSpan_ft: 10, requirePoleNumber: false, requireElevation: false },
  },
];

export function findNetworkType(id: NetworkTypeId | string | undefined): NetworkTypePreset {
  return NETWORK_TYPES.find((t) => t.id === id) ?? NETWORK_TYPES[0];
}

/** True when a DXF layer name looks like a route layer for this network type. */
export function isRouteLayer(preset: NetworkTypePreset, layer: string | undefined): boolean {
  if (!layer) return false;
  const up = layer.toUpperCase();
  return preset.routeLayerHints.some((h) => up.includes(h));
}
