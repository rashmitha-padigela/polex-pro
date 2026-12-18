// ============================================================================
// Unit-driven pole placement
// ----------------------------------------------------------------------------
// Generic architecture: a DISTRIBUTION family (C, A, B, …) groups construction
// ASSEMBLY UNITS (C1, C7-9, …). Each unit carries a *placement profile* — the
// spacing/height/class/framing rules used when the app auto-creates poles.
//
// Profiles come from three layers, in priority order:
//   1. a profile learned from a reference PDF the user supplied for that unit
//   2. a built-in engineering default derived from the unit's framing
//   3. nothing — in which case the caller keeps the existing manual workflow
//
// Nothing here is required: with no unit selected the designer behaves exactly
// as before. Adding a unit to ASSEMBLY_UNITS (any family letter) makes it
// appear in the UI and placement automatically — no code change needed.
// ============================================================================

import type { Attachment, PoleState, PoleType } from "@/components/pole-designer/types";
import {
  ASSEMBLY_UNITS, findAssemblyUnit, findInsulatorSpec, propsForUnit,
  type AssemblyUnit,
} from "@/components/pole-designer/insulators";
import type { PdfExtractionResult } from "@/lib/pdf-extract.functions";

const uid = () => Math.random().toString(36).slice(2, 10);

// ---------------------------------------------------------------------------
// Distribution families (derived from the unit catalog — never hard-coded)
// ---------------------------------------------------------------------------

export interface DistributionFamily {
  /** Leading letter(s) of the unit codes, e.g. "C". */
  id: string;
  label: string;
  units: AssemblyUnit[];
}

const FAMILY_LABELS: Record<string, string> = {
  A: "A Distribution — single phase",
  B: "B Distribution — two phase",
  C: "C Distribution — three phase",
  D: "D Distribution — services",
};

export function familyOfUnit(code: string): string {
  const m = String(code).trim().toUpperCase().match(/^[A-Z]+/);
  return m ? m[0] : "";
}

export function listDistributionFamilies(): DistributionFamily[] {
  const byId = new Map<string, AssemblyUnit[]>();
  for (const u of ASSEMBLY_UNITS) {
    const id = familyOfUnit(u.code);
    if (!id) continue;
    const arr = byId.get(id) ?? [];
    arr.push(u);
    byId.set(id, arr);
  }
  return [...byId.entries()]
    .map(([id, units]) => ({ id, label: FAMILY_LABELS[id] ?? `${id} Distribution`, units }))
    .sort((a, b) => a.id.localeCompare(b.id));
}

// ---------------------------------------------------------------------------
// Placement profiles
// ---------------------------------------------------------------------------

export type ProfileSource = "default" | "reference" | "manual";

export interface UnitPlacementProfile {
  unitCode: string;
  /** Nominal span between consecutive poles, ft. */
  span_ft: number;
  poleHeight_ft: number;
  poleClass: string;
  embed_ft: number;
  poleType: PoleType;
  /** Lateral offset applied to alternating poles (ft) — 0 for straight runs. */
  stagger_ft: number;
  source: ProfileSource;
  /** How many reference samples produced this profile (0 for defaults). */
  samples: number;
  learnedAt?: string;
  notes?: string;
}

/** Built-in default derived from the unit's own framing characteristics. */
export function defaultProfile(code: string): UnitPlacementProfile | null {
  const unit = findAssemblyUnit(code);
  if (!unit) return null;
  const spec = findInsulatorSpec(unit.insulatorType);
  const family = spec?.family ?? "pin";
  // Longer spans are supported by suspension framing, shorter ones by angle and
  // dead-end framing where tension changes direction.
  const span = family === "suspension" ? 300
    : family === "deadend" || family === "strain" ? 150
      : unit.mount === "pole-side" ? 200
        : 250;
  const height = unit.phases > 3 ? 45 : unit.crossarm_ft && unit.crossarm_ft >= 10 ? 45 : 40;
  return {
    unitCode: unit.code,
    span_ft: span,
    poleHeight_ft: height,
    poleClass: unit.phases > 3 ? "Class 2" : "Class 4",
    embed_ft: +(height / 10 + 2).toFixed(1),
    poleType: "wood",
    stagger_ft: 0,
    source: "default",
    samples: 0,
  };
}

// ---------------------------------------------------------------------------
// Reference-PDF learning
// ---------------------------------------------------------------------------

const FT_PER_DEG_LAT = 364_000;

function gpsDistanceFt(
  a: { gpsLat?: number; gpsLng?: number }, b: { gpsLat?: number; gpsLng?: number },
): number | null {
  if (a.gpsLat == null || a.gpsLng == null || b.gpsLat == null || b.gpsLng == null) return null;
  const dLat = (b.gpsLat - a.gpsLat) * FT_PER_DEG_LAT;
  const dLng = (b.gpsLng - a.gpsLng) * FT_PER_DEG_LAT * Math.cos((a.gpsLat * Math.PI) / 180);
  const d = Math.hypot(dLat, dLng);
  return Number.isFinite(d) && d > 0 ? d : null;
}

function median(xs: number[]): number {
  const s = [...xs].sort((x, y) => x - y);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

export interface LearnResult {
  profile: UnitPlacementProfile | null;
  /** Human-readable account of what was and was not derived. */
  notes: string[];
}

/**
 * Derive a placement profile for `code` from an AI-extracted reference drawing.
 * Only values actually present in the reference are adopted; everything else
 * falls back to the built-in default so an incomplete reference is still
 * useful and never produces invented engineering data.
 */
export function learnProfileFromExtraction(
  code: string, extraction: PdfExtractionResult,
): LearnResult {
  const base = defaultProfile(code) ?? {
    unitCode: code, span_ft: 200, poleHeight_ft: 40, poleClass: "Class 4",
    embed_ft: 6, poleType: "wood" as PoleType, stagger_ft: 0,
    source: "default" as ProfileSource, samples: 0,
  };
  const notes: string[] = [];

  const spanLens = extraction.spans
    .map((s) => s.span_ft)
    .filter((v): v is number => typeof v === "number" && Number.isFinite(v) && v > 10);

  const gpsLens: number[] = [];
  for (let i = 1; i < extraction.poles.length; i++) {
    const d = gpsDistanceFt(extraction.poles[i - 1], extraction.poles[i]);
    if (d != null && d > 10 && d < 5000) gpsLens.push(d);
  }

  const lens = spanLens.length ? spanLens : gpsLens;
  let span = base.span_ft;
  if (lens.length) {
    span = +median(lens).toFixed(1);
    notes.push(`Span ${span} ft from ${lens.length} reference ${spanLens.length ? "span record(s)" : "pole spacing sample(s)"}.`);
  } else {
    notes.push("Reference had no usable span or spacing data — keeping the unit default span.");
  }

  const heights = extraction.poles
    .map((p) => p.height_ft)
    .filter((v): v is number => typeof v === "number" && Number.isFinite(v) && v > 10);
  let height = base.poleHeight_ft;
  if (heights.length) {
    height = +median(heights).toFixed(1);
    notes.push(`Pole height ${height} ft from ${heights.length} reference pole(s).`);
  }

  const classes = extraction.poles.map((p) => p.poleClass).filter((c): c is string => !!c);
  const poleClass = classes.length ? mode(classes) : base.poleClass;
  if (classes.length) notes.push(`Pole class "${poleClass}" is the most common in the reference.`);

  const materials = extraction.poles.map((p) => p.material).filter((m): m is "wood" | "concrete" | "steel" => !!m);
  const poleType: PoleType = materials.length ? (mode(materials) as PoleType) : base.poleType;

  const samples = Math.max(lens.length, extraction.poles.length);
  if (!samples) {
    notes.push("No poles or spans were recognised in this reference — nothing was learned.");
    return { profile: null, notes };
  }

  return {
    profile: {
      ...base,
      span_ft: span,
      poleHeight_ft: height,
      poleClass,
      poleType,
      embed_ft: +(height / 10 + 2).toFixed(1),
      source: "reference",
      samples,
      learnedAt: new Date().toISOString(),
      notes: notes.join(" "),
    },
    notes,
  };
}

function mode<T extends string>(xs: T[]): T {
  const counts = new Map<T, number>();
  for (const x of xs) counts.set(x, (counts.get(x) ?? 0) + 1);
  return [...counts.entries()].sort((a, b) => b[1] - a[1])[0][0];
}

// ---------------------------------------------------------------------------
// Persistence (per project, browser-local — presentation preference data)
// ---------------------------------------------------------------------------

const storeKey = (projectId?: string | null) => `pd:unitProfiles:${projectId ?? "default"}`;

export function loadUnitProfiles(projectId?: string | null): Record<string, UnitPlacementProfile> {
  if (typeof window === "undefined") return {};
  try {
    const raw = window.localStorage.getItem(storeKey(projectId));
    return raw ? (JSON.parse(raw) as Record<string, UnitPlacementProfile>) : {};
  } catch { return {}; }
}

export function saveUnitProfile(profile: UnitPlacementProfile, projectId?: string | null): void {
  if (typeof window === "undefined") return;
  const all = loadUnitProfiles(projectId);
  all[profile.unitCode.toUpperCase()] = profile;
  try { window.localStorage.setItem(storeKey(projectId), JSON.stringify(all)); } catch { /* quota */ }
}

export function clearUnitProfile(code: string, projectId?: string | null): void {
  if (typeof window === "undefined") return;
  const all = loadUnitProfiles(projectId);
  delete all[code.toUpperCase()];
  try { window.localStorage.setItem(storeKey(projectId), JSON.stringify(all)); } catch { /* quota */ }
}

/** Learned profile when present, otherwise the built-in default, otherwise null. */
export function resolveProfile(code: string | null | undefined, projectId?: string | null): UnitPlacementProfile | null {
  if (!code) return null;
  const learned = loadUnitProfiles(projectId)[code.toUpperCase()];
  return learned ?? defaultProfile(code);
}

// ---------------------------------------------------------------------------
// Pole generation
// ---------------------------------------------------------------------------

export interface PlacementRequest {
  unitCode: string;
  profile: UnitPlacementProfile;
  /** Number of poles to create (>= 1). */
  count: number;
  /** Bearing of the run in degrees, 0 = +X (east). */
  headingDeg: number;
  /** Optional per-request span override. */
  span_ft?: number;
  /** Starting layout position, ft. */
  startX_ft: number;
  startZ_ft: number;
  /** Optional starting GPS; subsequent poles are georeferenced along the run. */
  startLat?: number;
  startLng?: number;
  /** Label letters continue from this index (poles already in the design). */
  labelStartIndex: number;
}

/** Attachments framing a pole per the assembly unit (empty when unknown). */
export function attachmentsForUnit(code: string): Attachment[] {
  const unit = findAssemblyUnit(code);
  if (!unit) return [];
  const out: Attachment[] = [];
  const insProps = propsForUnit(unit.code);
  const phases = ["A", "B", "C", "N", "A2", "B2", "C2"];

  if (unit.mount === "crossarm") {
    const armId = uid();
    out.push({
      id: armId,
      kind: "crossarm",
      name: `${unit.crossarm_ft ?? 8} ft ${unit.description}`,
      heightFromTop: 1.5,
      rotation_deg: 0, tilt_deg: 0, mountingAngle_deg: 0,
      props: {
        size_ft: unit.crossarm_ft ?? 8,
        thickness_in: 4.75,
        material: "Wood",
        mountSide: "front",
        // Insulators are separate, individually selectable attachments; the
        // arm only advertises how many slots it offers and draws none itself.
        insulatorQty: 0,
        armSlots: unit.insulatorQty,
        followRotation: 1,
        phaseSpacing_in: unit.phaseSpacing_in ?? 30,
        armType: unit.description,
        assemblyUnit: unit.code,
      },
    });
    for (let i = 0; i < unit.insulatorQty; i++) {
      out.push({
        id: uid(),
        kind: "insulator",
        name: `${unit.insulatorType} ${i + 1}`,
        heightFromTop: 1.5,
        rotation_deg: 0, tilt_deg: 0, mountingAngle_deg: 0,
        props: { ...insProps, crossarmId: armId, slot: i, mountSide: "front", phase: phases[i] ?? "A" },
      });
    }
  } else {
    for (let i = 0; i < unit.insulatorQty; i++) {
      out.push({
        id: uid(),
        kind: "insulator",
        name: `${unit.insulatorType} ${i + 1}`,
        heightFromTop: 1.5 + i * 2.5,
        rotation_deg: 0, tilt_deg: 0, mountingAngle_deg: 0,
        props: { ...insProps, mount: unit.mount, mountSide: i % 2 ? "back" : "front", phase: phases[i] ?? "A" },
      });
    }
  }
  return out;
}

/**
 * Build poles for a unit-driven run. Purely deterministic: the same request
 * always yields the same geometry, and every produced pole stays fully
 * editable (move, delete, re-unit) afterwards.
 */
export function generateUnitPoles(req: PlacementRequest): PoleState[] {
  const count = Math.max(1, Math.round(req.count));
  const span = req.span_ft && req.span_ft > 0 ? req.span_ft : req.profile.span_ft;
  const rad = (req.headingDeg * Math.PI) / 180;
  const dx = Math.cos(rad) * span;
  const dz = Math.sin(rad) * span;
  const perpX = -Math.sin(rad), perpZ = Math.cos(rad);
  const out: PoleState[] = [];

  for (let i = 0; i < count; i++) {
    const idx = req.labelStartIndex + i;
    const letter = String.fromCharCode(65 + (idx % 26)) + (idx >= 26 ? String(Math.floor(idx / 26)) : "");
    const stag = req.profile.stagger_ft ? (i % 2 ? req.profile.stagger_ft : 0) : 0;
    const x = req.startX_ft + dx * i + perpX * stag;
    const z = req.startZ_ft + dz * i + perpZ * stag;
    const pole: PoleState = {
      id: uid(),
      label: `Pole ${letter}`,
      type: req.profile.poleType,
      height_ft: req.profile.poleHeight_ft,
      poleClass: req.profile.poleClass,
      species: "SP",
      groundEmbed_ft: req.profile.embed_ft,
      layoutX_ft: x,
      layoutZ_ft: z,
      headingDeg: req.headingDeg,
      attachments: attachmentsForUnit(req.unitCode),
    };
    if (req.startLat != null && req.startLng != null) {
      const north_ft = -(z - req.startZ_ft);   // plan +Z is south
      const east_ft = x - req.startX_ft;
      pole.gpsLat = req.startLat + north_ft / FT_PER_DEG_LAT;
      pole.gpsLng = req.startLng
        + east_ft / (FT_PER_DEG_LAT * Math.cos((req.startLat * Math.PI) / 180));
    }
    out.push(pole);
  }
  return out;
}
