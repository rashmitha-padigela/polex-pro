// Insulator catalog + construction assembly unit mapping.
//
// Design goals (all additive — nothing here is required for a drawing):
//   * Selecting an insulator TYPE resolves a default construction ASSEMBLY
//     UNIT (e.g. "Pin Insulator" -> "C1") and a default geometry/spec set.
//   * Every resolved value is only a *default*: the user may override the unit
//     or any single property afterwards and the override is never re-applied
//     over.
//   * When no unit is known (unmapped type, custom type, legacy attachment
//     saved before this feature existed) the drawing falls back to the generic
//     geometry that the app has always used. Missing unit never blocks or
//     changes the create-drawing workflow.
//
// Reference material: utility construction assembly unit sheets (3-phase "C"
// units, double-circuit configurations) and standard insulator class data.

export type InsulatorFamily =
  | "pin"
  | "post"
  | "suspension"
  | "strain"
  | "deadend"
  | "spool";

/** Drawing geometry, inches. Consumed by the 2D elevation and the 3D scene. */
export interface InsulatorGeometry {
  /** Overall vertical height of the insulator body. */
  height_in: number;
  /** Widest shed / skirt diameter. */
  diameter_in: number;
  /** Number of sheds (petticoats) drawn on the body. */
  sheds: number;
  /** Length of the pin / stud below the body (0 when suspended). */
  stud_in: number;
  /** true = hangs below the attach point (suspension / strain). */
  hanging: boolean;
  /** Body colour used in 2D + 3D. */
  color: string;
}

export interface InsulatorSpec {
  id: string;               // stable key, also the display label
  family: InsulatorFamily;
  /** Default construction assembly unit; undefined = no mapping (still valid). */
  defaultUnit?: string;
  material: string;
  voltageRating_kV: number;
  minVoltage_kV: number;
  maxVoltage_kV: number;
  mechanicalStrength_kN: number;
  defaultMount: "pole-top" | "pole-side" | "crossarm";
  application: string;
  geometry: InsulatorGeometry;
}

const geom = (g: Partial<InsulatorGeometry>): InsulatorGeometry => ({
  height_in: 6, diameter_in: 5, sheds: 2, stud_in: 4, hanging: false,
  color: "#f3f4f6", ...g,
});

/** Canonical catalog. Add new entries here — nothing else needs to change. */
export const INSULATOR_CATALOG: InsulatorSpec[] = [
  {
    id: "Pin Insulator", family: "pin", defaultUnit: "C1",
    material: "Porcelain", voltageRating_kV: 15, minVoltage_kV: 11, maxVoltage_kV: 33,
    mechanicalStrength_kN: 10, defaultMount: "crossarm",
    application: "Low to medium voltage tangent construction",
    geometry: geom({ height_in: 6.5, diameter_in: 5.5, sheds: 2, stud_in: 4, color: "#6b4423" }),
  },
  {
    id: "Pole Top Insulator", family: "pin", defaultUnit: "C1",
    material: "Porcelain", voltageRating_kV: 15, minVoltage_kV: 11, maxVoltage_kV: 35,
    mechanicalStrength_kN: 12, defaultMount: "pole-top",
    application: "Pole-top pin on centre phase / neutral support",
    geometry: geom({ height_in: 7, diameter_in: 5.5, sheds: 2, stud_in: 4, color: "#6b4423" }),
  },
  {
    id: "Line Post Insulator", family: "post", defaultUnit: "C2",
    material: "Polymer", voltageRating_kV: 35, minVoltage_kV: 11, maxVoltage_kV: 230,
    mechanicalStrength_kN: 15, defaultMount: "pole-side",
    application: "Vertical / armless construction, high mechanical stability",
    geometry: geom({ height_in: 14, diameter_in: 5, sheds: 6, stud_in: 6, color: "#cbd5e1" }),
  },
  {
    id: "Suspension Insulator", family: "suspension", defaultUnit: "C7",
    material: "Polymer", voltageRating_kV: 69, minVoltage_kV: 69, maxVoltage_kV: 765,
    mechanicalStrength_kN: 70, defaultMount: "crossarm",
    application: "High-voltage transmission suspension strings",
    geometry: geom({ height_in: 22, diameter_in: 6.5, sheds: 5, stud_in: 0, hanging: true, color: "#9ca3af" }),
  },
  {
    id: "Strain Insulator", family: "strain", defaultUnit: "C8",
    material: "Polymer", voltageRating_kV: 69, minVoltage_kV: 11, maxVoltage_kV: 765,
    mechanicalStrength_kN: 90, defaultMount: "pole-side",
    application: "In-line tension / guy strain applications",
    geometry: geom({ height_in: 16, diameter_in: 3.5, sheds: 0, stud_in: 0, hanging: false, color: "#d1d5db" }),
  },
  {
    id: "Dead-End Insulator", family: "deadend", defaultUnit: "C7-9",
    material: "Polymer", voltageRating_kV: 35, minVoltage_kV: 11, maxVoltage_kV: 230,
    mechanicalStrength_kN: 70, defaultMount: "crossarm",
    application: "Dead-end / termination structures",
    geometry: geom({ height_in: 18, diameter_in: 4.5, sheds: 5, stud_in: 0, hanging: true, color: "#9ca3af" }),
  },
  {
    // Distribution dead-end string: horizontal bell stack between a
    // clamp at the arm end and the conductor. Porcelain-grey bells with
    // galvanised steel hardware — same visual language as the transmission
    // "Dead-End Insulator" above, which is intentionally left untouched.
    id: "Distribution Dead-End Insulator", family: "deadend", defaultUnit: "C7-9",
    material: "Porcelain", voltageRating_kV: 15, minVoltage_kV: 11, maxVoltage_kV: 35,
    mechanicalStrength_kN: 50, defaultMount: "crossarm",
    application: "Distribution dead-end / termination, horizontal strain string",
    geometry: geom({ height_in: 20, diameter_in: 5, sheds: 7, stud_in: 0, hanging: false, color: "#9ca3af" }),
  },
  {
    id: "Spool Insulator", family: "spool", defaultUnit: "C1",
    material: "Porcelain", voltageRating_kV: 0.6, minVoltage_kV: 0, maxVoltage_kV: 1,
    mechanicalStrength_kN: 13, defaultMount: "pole-side",
    application: "Secondary / neutral rack and clevis mounting",
    geometry: geom({ height_in: 3.25, diameter_in: 3.25, sheds: 1, stud_in: 3, color: "#e5e7eb" }),
  },
];

export const INSULATOR_TYPE_IDS = INSULATOR_CATALOG.map((s) => s.id);

/** Generic fallback used for unknown / custom types — matches legacy drawing. */
export const GENERIC_INSULATOR: InsulatorSpec = {
  id: "Insulator", family: "pin",
  material: "Porcelain", voltageRating_kV: 15, minVoltage_kV: 0, maxVoltage_kV: 35,
  mechanicalStrength_kN: 10, defaultMount: "crossarm",
  application: "Generic insulator",
  geometry: geom({}),
};

export function findInsulatorSpec(type: string | undefined | null): InsulatorSpec | undefined {
  if (!type) return undefined;
  const t = String(type).trim().toLowerCase();
  return INSULATOR_CATALOG.find((s) => s.id.toLowerCase() === t);
}

// ---------------------------------------------------------------------------
// Construction assembly units
// ---------------------------------------------------------------------------

export interface AssemblyUnit {
  code: string;
  description: string;
  phases: number;
  /** Insulator type this unit frames with. */
  insulatorType: string;
  insulatorQty: number;
  mount: "pole-top" | "pole-side" | "crossarm";
  /** Crossarm length (ft), when the unit uses one. */
  crossarm_ft?: number;
  /** Phase spacing along the arm, inches. */
  phaseSpacing_in?: number;
  neutral: boolean;
}

/** Assembly units keyed by code. Extend freely — UI reads this list. */
export const ASSEMBLY_UNITS: AssemblyUnit[] = [
  { code: "C1", description: "3Φ crossarm, single support", phases: 3, insulatorType: "Pin Insulator", insulatorQty: 3, mount: "crossarm", crossarm_ft: 8, phaseSpacing_in: 42, neutral: true },
  { code: "C1N", description: "3Φ crossarm, single support (no neutral)", phases: 3, insulatorType: "Pin Insulator", insulatorQty: 3, mount: "crossarm", crossarm_ft: 8, phaseSpacing_in: 42, neutral: false },
  { code: "C1-1", description: "3Φ crossarm tangent, double support", phases: 3, insulatorType: "Pin Insulator", insulatorQty: 6, mount: "crossarm", crossarm_ft: 8, phaseSpacing_in: 42, neutral: true },
  { code: "C1-2", description: "3Φ crossarm, single support, saddle pins", phases: 3, insulatorType: "Pin Insulator", insulatorQty: 3, mount: "crossarm", crossarm_ft: 8, phaseSpacing_in: 42, neutral: true },
  { code: "C2", description: "3Φ angle construction, crossarm", phases: 3, insulatorType: "Line Post Insulator", insulatorQty: 3, mount: "crossarm", crossarm_ft: 8, phaseSpacing_in: 42, neutral: true },
  { code: "C2-2", description: "3Φ angle, double arm", phases: 3, insulatorType: "Line Post Insulator", insulatorQty: 6, mount: "crossarm", crossarm_ft: 8, phaseSpacing_in: 42, neutral: true },
  { code: "C3", description: "3Φ large angle, vertical construction", phases: 3, insulatorType: "Line Post Insulator", insulatorQty: 3, mount: "pole-side", neutral: true },
  { code: "C5", description: "3Φ vertical (armless) construction", phases: 3, insulatorType: "Line Post Insulator", insulatorQty: 3, mount: "pole-side", neutral: true },
  { code: "C7", description: "3Φ suspension, crossarm construction", phases: 3, insulatorType: "Suspension Insulator", insulatorQty: 3, mount: "crossarm", crossarm_ft: 10, phaseSpacing_in: 48, neutral: true },
  { code: "C7-9", description: "3Φ single dead-end, 10' four-wire", phases: 3, insulatorType: "Dead-End Insulator", insulatorQty: 4, mount: "crossarm", crossarm_ft: 10, phaseSpacing_in: 37, neutral: true },
  { code: "C8", description: "3Φ double dead-end, crossarm", phases: 3, insulatorType: "Strain Insulator", insulatorQty: 6, mount: "crossarm", crossarm_ft: 10, phaseSpacing_in: 37, neutral: true },
  { code: "C9", description: "3Φ crossarm, double circuit", phases: 6, insulatorType: "Pin Insulator", insulatorQty: 6, mount: "crossarm", crossarm_ft: 10, phaseSpacing_in: 37, neutral: true },
];

export const ASSEMBLY_UNIT_CODES = ASSEMBLY_UNITS.map((u) => u.code);

export function findAssemblyUnit(code: string | undefined | null): AssemblyUnit | undefined {
  if (!code) return undefined;
  const c = String(code).trim().toUpperCase();
  return ASSEMBLY_UNITS.find((u) => u.code.toUpperCase() === c);
}

/** Default unit for a type, or undefined when the type has no mapping. */
export function defaultUnitForType(type: string): string | undefined {
  return findInsulatorSpec(type)?.defaultUnit;
}

export type InsulatorProps = Record<string, string | number>;

/**
 * Resolve the property patch applied when the user picks an insulator TYPE.
 * Only defaults are produced; the caller merges them and the user can edit
 * anything afterwards. An unmapped type yields the type alone (legacy path).
 */
export function propsForType(type: string): InsulatorProps {
  const spec = findInsulatorSpec(type);
  if (!spec) return { type };
  const g = spec.geometry;
  const patch: InsulatorProps = {
    type: spec.id,
    material: spec.material,
    voltageRating_kV: spec.voltageRating_kV,
    strength_kN: spec.mechanicalStrength_kN,
    mount: spec.defaultMount,
    height_in: g.height_in,
    diameter_in: g.diameter_in,
    sheds: g.sheds,
  };
  if (spec.defaultUnit) patch.assemblyUnit = spec.defaultUnit;
  return patch;
}

/**
 * Property patch for an assembly unit. Empty patch (no keys beyond the unit
 * itself) when the code is unknown — the drawing continues unchanged.
 */
export function propsForUnit(code: string): InsulatorProps {
  const unit = findAssemblyUnit(code);
  if (!unit) return { assemblyUnit: code };
  const patch: InsulatorProps = {
    assemblyUnit: unit.code,
    type: unit.insulatorType,
    mount: unit.mount,
    unitQty: unit.insulatorQty,
  };
  if (unit.phaseSpacing_in) patch.phaseSpacing_in = unit.phaseSpacing_in;
  if (unit.crossarm_ft) patch.crossarm_ft = unit.crossarm_ft;
  const spec = findInsulatorSpec(unit.insulatorType);
  if (spec) {
    patch.material = spec.material;
    patch.voltageRating_kV = spec.voltageRating_kV;
    patch.strength_kN = spec.mechanicalStrength_kN;
    patch.height_in = spec.geometry.height_in;
    patch.diameter_in = spec.geometry.diameter_in;
    patch.sheds = spec.geometry.sheds;
  }
  return patch;
}

/**
 * Geometry actually used for drawing: explicit per-attachment overrides win,
 * then the catalog spec for the type, then the generic legacy geometry.
 * Never throws and never depends on a unit being present.
 */
export function resolveGeometry(props: InsulatorProps | undefined): InsulatorGeometry {
  const p = props ?? {};
  const spec = findInsulatorSpec(p.type as string) ?? GENERIC_INSULATOR;
  const num = (v: unknown, fallback: number) => {
    const n = Number(v);
    return Number.isFinite(n) && n > 0 ? n : fallback;
  };
  const sheds = Number(p.sheds);
  return {
    height_in: num(p.height_in, spec.geometry.height_in),
    diameter_in: num(p.diameter_in, spec.geometry.diameter_in),
    sheds: Number.isFinite(sheds) && sheds >= 0 ? sheds : spec.geometry.sheds,
    stud_in: num(p.stud_in, spec.geometry.stud_in),
    hanging: p.hanging !== undefined ? String(p.hanging) === "true" : spec.geometry.hanging,
    color: typeof p.color === "string" && p.color ? p.color : spec.geometry.color,
  };
}

/** Short badge text for the sheet / attribute table, "" when no unit set. */
export function unitLabel(props: InsulatorProps | undefined): string {
  const code = props?.assemblyUnit;
  if (!code) return "";
  const unit = findAssemblyUnit(String(code));
  return unit ? `${unit.code} — ${unit.description}` : String(code);
}

/** True for the distribution dead-end string (horizontal red bell stack). */
export function isDistributionDeadEnd(props: InsulatorProps | undefined): boolean {
  return String(props?.type ?? "").trim().toLowerCase() === "distribution dead-end insulator";
}
