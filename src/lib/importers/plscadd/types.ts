// Data model for PLS-CADD KMZ/KML imports.
//
// PLS-CADD does not use ExtendedData: it writes one Folder per structure and
// per line section, one Placemark per physical member (pole shaft, crossarm,
// insulator string, guy, conductor), and stores engineering attributes in
// BalloonStyle CDATA HTML referenced through styleUrl. This model keeps every
// element we find — including unrecognised ones — so nothing is discarded.

export type PlsAssetType =
  | "structure"
  | "pole"
  | "tower"
  | "crossarm"
  | "insulator"
  | "conductor"
  | "groundwire"
  | "guy"
  | "transformer"
  | "attachment"
  | "hardware"
  | "span"
  | "centerline"
  | "overlay"
  | "networklink"
  | "other";

export const PLS_ASSET_TYPES: PlsAssetType[] = [
  "structure", "pole", "tower", "crossarm", "insulator", "conductor",
  "groundwire", "guy", "transformer", "attachment", "hardware", "span",
  "centerline", "overlay", "networklink", "other",
];

export const PLS_TYPE_LABELS: Record<PlsAssetType, string> = {
  structure: "Structures",
  pole: "Poles",
  tower: "Towers",
  crossarm: "Crossarms",
  insulator: "Insulators",
  conductor: "Conductors",
  groundwire: "Ground / Shield Wires",
  guy: "Guy Wires",
  transformer: "Transformers",
  attachment: "Attachment Points",
  hardware: "Hardware / Fittings",
  span: "Span Information",
  centerline: "Centerline / Alignment",
  overlay: "Ground Overlays",
  networklink: "Network Links",
  other: "Other KMZ Objects",
};

/** Per-type map + 3D fallback colours (used when the KML style has none). */
export const PLS_TYPE_COLORS: Record<PlsAssetType, string> = {
  structure: "#f59e0b",
  pole: "#a16207",
  tower: "#64748b",
  crossarm: "#b45309",
  insulator: "#0ea5e9",
  conductor: "#22c55e",
  groundwire: "#eab308",
  guy: "#94a3b8",
  transformer: "#ef4444",
  attachment: "#38bdf8",
  hardware: "#c084fc",
  span: "#14b8a6",
  centerline: "#f472b6",
  overlay: "#7dd3fc",
  networklink: "#fb923c",
  other: "#9ca3af",
};

export type PlsGeometryKind =
  | "Point" | "LineString" | "LinearRing" | "Polygon" | "Model" | "Track";

export interface PlsModelRef {
  href?: string;
  resolved?: boolean;
  heading?: number;
  tilt?: number;
  roll?: number;
  scale?: [number, number, number];
}

export interface PlsGeometry {
  kind: PlsGeometryKind;
  /** [lng, lat, alt?] tuples, exactly as authored (never flattened). */
  coordinates: number[][];
  /** Polygon inner boundaries. */
  holes?: number[][][];
  altitudeMode?: string;
  extrude?: boolean;
  tessellate?: boolean;
  model?: PlsModelRef;
}

export interface PlsResourceRef {
  href: string;
  kind: "icon" | "model" | "texture" | "kml" | "other";
  resolved: boolean;
}

export interface PlsSectionInfo {
  sectionNo?: string;
  voltage_kV?: number;
  cable?: string;
  fromStructure?: string;
  toStructure?: string;
  fromSet?: string;
  toSet?: string;
  setName?: string;
  condition?: string;
  catenary_ft?: number;
  tension_lb?: number;
}

export interface PlsAsset {
  id: string;
  type: PlsAssetType;
  name: string;
  /** id attribute from the KML geometry/placemark, when present. */
  sourceId?: string;
  description?: string;
  /** Folder names from Document root down to the owning folder. */
  folderPath: string[];
  /** PLS-CADD structure name this asset belongs to, when derivable. */
  parentStructure?: string;
  parentAssetId?: string;
  geometries: PlsGeometry[];
  bbox?: [number, number, number, number];
  centroid?: [number, number, number];
  altitudeMode?: string;
  minAltitude?: number;
  maxAltitude?: number;
  /** Vertical / horizontal extent in metres (used for classification + UI). */
  verticalExtent_m?: number;
  horizontalExtent_m?: number;
  style?: { stroke?: string; strokeWidth?: number; fill?: string; icon?: string };
  /** Merged, human-readable attributes (ExtendedData + balloon-derived). */
  attributes: Record<string, unknown>;
  raw: {
    styleUrl?: string;
    balloonText?: string;
    extendedData?: Record<string, unknown>;
    schemaData?: Record<string, unknown>;
    /** Unrecognised KML children preserved verbatim. */
    unknownElements?: Record<string, string>;
  };
  resources: PlsResourceRef[];
  section?: PlsSectionInfo;
}

export interface PlsNode {
  id: string;
  name: string;
  kind: "folder" | "asset";
  assetId?: string;
  assetType?: PlsAssetType;
  children: PlsNode[];
  /** Total assets in this subtree. */
  assetCount: number;
}

export interface PlsIssue {
  level: "warn" | "error";
  message: string;
  where?: string;
}

export interface PlsImportReport {
  kmlFiles: string[];
  zipEntries: string[];
  totalAssets: number;
  placemarks: number;
  geometries: number;
  counts: Record<PlsAssetType, number>;
  /** Physical structures after merging location markers with their 3D member meshes. */
  structures?: PlsStructureSummary[];
  modelsLoaded: number;
  missingResources: string[];
  issues: PlsIssue[];
}

export interface PlsProjectInfo {
  name?: string;
  description?: string;
  coordinateSystem?: string;
  generator?: string;
}

export interface PlsCaddModel {
  project: PlsProjectInfo;
  assets: PlsAsset[];
  tree: PlsNode[];
  report: PlsImportReport;
}

export interface PlsStructureSummary {
  name: string;
  lng: number;
  lat: number;
  /** Asset ids of every marker / shaft mesh merged into this structure. */
  assetIds: string[];
  /** True when only a mesh was found (no location marker) — review advised. */
  meshOnly: boolean;
}
