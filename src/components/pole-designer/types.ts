import { fitCalibrationStick } from "@/lib/pole-design/calibration-stick";
export type PoleType = "wood" | "concrete" | "steel" | "iron";

export type MountSide = "front" | "back" | "left" | "right";

export type AttachmentKind =
  | "crossarm"
  | "insulator"
  | "conductor"
  | "transformer"
  | "guy"
  | "arrester"
  | "fuse"
  | "regulator"
  | "streetlight"
  | "groundwire"
  | "riser"
  | "poletag"
  | "bolt"
  | "ringbolt";

export type ConductorClass = "primary" | "secondary" | "neutral" | "communication" | "transmission";

export interface Attachment {
  id: string;
  kind: AttachmentKind;
  name: string;
  heightFromTop: number; // ft
  rotation_deg: number;
  tilt_deg: number;
  mountingAngle_deg: number;
  props: Record<string, string | number>;
}

export interface PoleMediaAsset {
  id: string;
  kind: "image" | "document";
  name: string;
  mimeType: string;
  sizeBytes?: number;
  dataUrl?: string;
  storagePath?: string;
  storageBucket?: string;
  /** Optional attachment ID when this image/document belongs to a specific equipment item on the pole. */
  attachmentId?: string;
  /** Optional relational DB record ID (e.g., pole_photos.id or reports.id). */
  sourceRecordId?: string;
  category?: string;
  notes?: string;
  addedAt: string;
}

export type ElevationSource = "google" | "manual" | "pointcloud" | "unknown";

export interface PoleState {
  id: string;
  label: string;                // "Pole A"
  type: PoleType;
  height_ft: number;
  poleClass: string;
  species?: string;              // wood only; absent for other materials
  /** Source-attributed engineering fields not yet used by scene geometry. */
  attributes?: Record<string, string | number>;
  /** Optional circumferences from the user's loaded pole table (inches). */
  topCircumference_in?: number;
  circumference6ftFromButt_in?: number;
  poleTableSource?: string;
  groundEmbed_ft: number;
  gpsLat?: number;
  gpsLng?: number;
  /** Original post-reprojection WGS84 coordinate used for drift auditing. */
  sourceGpsLat?: number;
  sourceGpsLng?: number;
  sourceCrs?: string;
  attachments: Attachment[];
  /** Single-support cables carried by this pole only (no second pole required). */
  hangingCables?: import("@/lib/pole-design/hanging-cable").HangingCable[];
  /** Survey calibration stick mounted on the pole face (display + dead load + datum). */
  calibrationStick?: import("@/lib/pole-design/calibration-stick").CalibrationStickConfig;
  // Position in world layout (meters -> converted to ft internally); used
  // for placing multiple poles side by side in the 3D scene.
  layoutX_ft: number;
  // Optional Z axis in the plan-view editor (perpendicular to layoutX).
  // Defaults to 0 so existing 3D placement/rendering is unchanged.
  layoutZ_ft?: number;
  // Optional heading (degrees, 0 = +X) used by the 2D plan editor to draw
  // pole orientation and by exporters; also drives the individual 3D compass.
  headingDeg?: number;
  compassVisible?: boolean;
  // Terrain elevation of the pole base in feet AMSL. Populated from Google
  // Elevation API using gpsLat/gpsLng, or entered manually. `manual` values
  // survive refreshes until the user explicitly re-fetches.
  groundElevation_ft?: number;
  elevationSource?: ElevationSource;
  /** Vertical reference of groundElevation_ft, e.g. "NAVD88 (GEOID18)" or "EGM96 mean sea level (Google)". */
  elevationDatum?: string;
  elevationUpdatedAt?: string;  // ISO
  /** How gpsLat/gpsLng was obtained; "estimated" = visual estimate awaiting survey/LiDAR confirmation. */
  locationStatus?: "estimated" | "confirmed" | "lidar" | "map-selected";
  /** Where the location came from, e.g. "Manual Street View / Map Placement". */
  locationSource?: string;
  poleTag?: string;
  inspectionStatus?: string;
  inspectionNotes?: string;
  /** Street View capture record. Imagery date is the panorama's, never the pole's install/inspection date. */
  streetViewCapture?: {
    panoId: string;
    imageDate?: string;
    cameraLat: number; cameraLng: number;
    heading: number; pitch: number; zoom: number;
    estDistance_m?: number;
    capturedAt: string;
  };
  /** Associated photos, inspection images, and engineering documents linked to this pole or its equipment. */
  assets?: PoleMediaAsset[];
}

export interface Span {
  id: string;
  fromPoleId: string;
  toPoleId: string;
  fromRef: string;   // endpoint ref within fromPole
  toRef: string;     // endpoint ref within toPole
  conductorType: ConductorClass;
  size: string;
  sag_ft: number;
  tension_lb: number;
  span_ft: number;
  color: string;
  phase?: string;         // "A" | "B" | "C" | "N" | ... (optional; inferred from endpoint if absent)
  label?: string;
  clearanceMargin_ft?: number;
  /**
   * Auto Sag: when true the sag/tension are recomputed from the conductor
   * spec, span length and the active NESC load case (catenary/parabolic
   * engine in src/lib/nesc/load-cases.ts) whenever any input changes, and the
   * result is what clearance checks and the 3D curve use.
   */
  sagAuto?: boolean;
  /** Human-readable description of how an auto sag value was derived. */
  sagBasis?: string;
  _manualEdit?: boolean;  // set true when the user edits a span; auto-fix leaves it alone
  _autoGenerated?: boolean; // set true when created by auto-wire / auto-fix
}

/** Ground-to-top height: Total Pole Length − Embedded Depth (never negative). */
export function aboveGroundHeight(p: Pick<PoleState, "height_ft" | "groundEmbed_ft">): number {
  const embed = Number.isFinite(p.groundEmbed_ft) ? Math.max(0, p.groundEmbed_ft) : 0;
  return Math.max(0, p.height_ft - embed);
}
export function embedDepth(p: Pick<PoleState, "groundEmbed_ft">): number {
  return Number.isFinite(p.groundEmbed_ft) ? Math.max(0, p.groundEmbed_ft) : 0;
}

/** Automatic setting depth applied to height edits, not imported survey data. */
export function automaticEmbeddedLength(heightFt: number): number {
  return heightFt * 0.1 + 2;
}


/** Alias keys with identical meaning to a canonical pole field (old imports, libraries, lookups). */
export const POLE_ATTRIBUTE_ALIASES: Record<string, string> = {
  tipCircumference_in: 'topCircumference_in', tip_circumference_in: 'topCircumference_in', topCircumference: 'topCircumference_in',
  buttCircumference_in: 'circumference6ftFromButt_in', circumference_6ft_in: 'circumference6ftFromButt_in', circumference6ft_in: 'circumference6ftFromButt_in',
  length_ft: 'height_ft', pole_length_ft: 'height_ft', embed_ft: 'groundEmbed_ft', embedment_ft: 'groundEmbed_ft', embeddedLength_ft: 'groundEmbed_ft',
  class: 'poleClass', pole_class: 'poleClass', heading_deg: 'headingDeg', azimuth_deg: 'headingDeg', elevation_ft: 'groundElevation_ft',
  latitude: 'gpsLat', longitude: 'gpsLng', stock_number: 'stockNumber', partNumber: 'stockNumber', catalogNumber: 'stockNumber',
  property_set: 'propertySet', material_property_set: 'materialPropertySet', topCut: 'topCut_ft', bottomCut: 'bottomCut_ft',
  mor: 'mor_ksi', modulus: 'modulus_ksi', density: 'density_lb_ft3', drag_coeff: 'dragCoefficient', ultimate_load: 'ultimateLoad_kips',
};
/** Pole fields stored directly on PoleState; copies inside attributes are redundant. */
export const POLE_ROOT_KEYS = ['label', 'type', 'height_ft', 'poleClass', 'species', 'groundEmbed_ft', 'layoutX_ft', 'layoutZ_ft', 'groundElevation_ft', 'gpsLat', 'gpsLng', 'headingDeg', 'topCircumference_in', 'circumference6ftFromButt_in'] as const;

/** Merge alias/duplicate attributes into one canonical field; existing canonical values always win, nothing is invented. */
export function dedupePoleAttributes(pole: PoleState): PoleState {
  if (!pole.attributes) return pole;
  const attrs: Record<string, string | number> = {}; const root: Record<string, unknown> = {};
  const roots = new Set<string>(POLE_ROOT_KEYS);
  const entries = Object.entries(pole.attributes).sort(([a], [b]) => Number(a in POLE_ATTRIBUTE_ALIASES) - Number(b in POLE_ATTRIBUTE_ALIASES));
  let changed = false;
  for (const [rawKey, v] of entries) {
    const key = POLE_ATTRIBUTE_ALIASES[rawKey] ?? rawKey;
    if (key !== rawKey) changed = true;
    if (v === '' || v == null) { if (key !== rawKey) continue; attrs[key] = v; continue; }
    if (roots.has(key)) {
      changed = true;
      const current = (pole as unknown as Record<string, unknown>)[key];
      const numericRoot = !['label', 'type', 'poleClass', 'species'].includes(key);
      const value = numericRoot ? Number(v) : v;
      if ((current == null || current === '') && root[key] == null && (!numericRoot || Number.isFinite(value))) root[key] = value;
      continue;
    }
    if (key in attrs) continue; // canonical value already present
    attrs[key] = v;
  }
  if (!changed) return pole;
  const next = { ...pole, ...root, attributes: attrs } as PoleState;
  if (next.type !== 'wood') next.species = undefined;
  return next;
}

export function applyPolePropertyPatch(pole: PoleState, patch: Partial<PoleState>): PoleState {
  const next = dedupePoleAttributes({ ...pole, ...patch });
  if (next.type !== 'wood') {
    next.species = undefined;
    if (next.attributes?.species !== undefined) {
      next.attributes = { ...next.attributes };
      delete next.attributes.species;
    }
  }
  if (patch.height_ft !== undefined && patch.height_ft !== pole.height_ft && Number.isFinite(patch.height_ft) && patch.height_ft > 0) {
    next.groundEmbed_ft = automaticEmbeddedLength(patch.height_ft);
  }
  if (next.height_ft !== pole.height_ft || next.groundEmbed_ft !== pole.groundEmbed_ft) {
    const maxDepth = Math.max(0, aboveGroundHeight(next) - 0.5);
    next.attachments = next.attachments.map(a => ({ ...a, heightFromTop: Math.max(0, Math.min(maxDepth, a.heightFromTop)) }));
    if (next.calibrationStick) next.calibrationStick = fitCalibrationStick(next.calibrationStick, aboveGroundHeight(next));
  }
  if (next.layoutX_ft !== pole.layoutX_ft || next.layoutZ_ft !== pole.layoutZ_ft || next.headingDeg !== pole.headingDeg) {
    next.attachments = next.attachments.map(a => {
      if (a.kind !== "guy" || a.props.anchorX_ft !== undefined) return a;
      const angle = ((Number(a.props.direction_deg) || 0) + a.rotation_deg + (pole.headingDeg ?? 0)) * Math.PI / 180;
      const lead = Number(a.props.leadLength_ft) || 20;
      return { ...a, props: { ...a.props, anchorX_ft: pole.layoutX_ft + Math.cos(angle) * lead, anchorZ_ft: (pole.layoutZ_ft ?? 0) + Math.sin(angle) * lead } };
    });
  }
  return next;
}

export function normalizePoleHeading(degrees: number): number {
  return Number.isFinite(degrees) ? ((degrees % 360) + 360) % 360 : 0;
}

export function renamePole(poles: PoleState[], id: string, label: string): PoleState[] {
  const trimmed = label.trim();
  return trimmed ? poles.map(p => p.id === id ? { ...p, label: trimmed } : p) : poles;
}

export interface PoleGeometryIssue {
  field: "height_ft" | "groundEmbed_ft";
  severity: "error" | "warning";
  message: string;
}

/**
 * Validate the physical pole geometry. Above-ground height is always
 * Total Pole Length − Embedded Depth; this check flags inputs that would make
 * that result meaningless instead of silently clamping them.
 */
export function validatePoleGeometry(p: Pick<PoleState, "height_ft" | "groundEmbed_ft">): PoleGeometryIssue[] {
  const issues: PoleGeometryIssue[] = [];
  if (!Number.isFinite(p.height_ft) || p.height_ft <= 0) {
    issues.push({ field: "height_ft", severity: "error", message: "Total pole length is missing or not greater than 0." });
  }
  if (!Number.isFinite(p.groundEmbed_ft)) {
    issues.push({ field: "groundEmbed_ft", severity: "warning", message: "Embedded depth is missing; the full pole length is treated as above ground." });
  } else if (p.groundEmbed_ft < 0) {
    issues.push({ field: "groundEmbed_ft", severity: "error", message: "Embedded depth cannot be negative." });
  } else if (Number.isFinite(p.height_ft) && p.groundEmbed_ft >= p.height_ft) {
    issues.push({ field: "groundEmbed_ft", severity: "error", message: "Embedded depth must be less than the total pole length." });
  }
  return issues;
}
