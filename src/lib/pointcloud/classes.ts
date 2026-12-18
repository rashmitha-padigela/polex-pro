// ASPRS LAS classification codes, interpreted per point data record format.
// The code stored in the file is authoritative: names/colours are display only,
// and codes a format leaves reserved or user-definable are shown by number.

import { CAT } from "./types";

/** Keys 0–255 are real LAS codes. Keys ≥ 256 are app-derived groups for files with no codes. */
export const DERIVED_BASE = 256;
export const LUT_SIZE = 512;

// LAS 1.1–1.4 point formats 0–5 (LAS 1.4 R15 Table 9).
const LEGACY: Record<number, string> = {
  0: "Created, never classified", 1: "Unclassified", 2: "Ground", 3: "Low Vegetation", 4: "Medium Vegetation",
  5: "High Vegetation", 6: "Building", 7: "Low Point (noise)", 8: "Model Key-point (mass point)", 9: "Water", 12: "Overlap Points",
};
// LAS 1.4 point formats 6–10 (LAS 1.4 R15 Table 17). 8 and 12 are reserved here (overlap became a flag).
const MODERN: Record<number, string> = {
  0: "Created, never classified", 1: "Unclassified", 2: "Ground", 3: "Low Vegetation", 4: "Medium Vegetation",
  5: "High Vegetation", 6: "Building", 7: "Low Point (noise)", 9: "Water", 10: "Rail", 11: "Road Surface",
  13: "Wire – Guard (Shield)", 14: "Wire – Conductor (Phase)", 15: "Transmission Tower", 16: "Wire-Structure Connector",
  17: "Bridge Deck", 18: "High Noise", 19: "Overhead Structure", 20: "Ignored Ground", 21: "Snow", 22: "Temporal Exclusion",
};

export const DEFAULT_CLASS_COLORS: Record<number, string> = {
  0: "#8a8a8a", 1: "#c4c4c4", 2: "#8b5a2b", 3: "#9be27a", 4: "#3fae3f", 5: "#1f6b2a", 6: "#f28c28", 7: "#e53935",
  8: "#26c6da", 9: "#1e6fd9", 10: "#555555", 11: "#f2d21b", 12: "#d63fd6", 13: "#8e44ad", 14: "#fff200", 15: "#ff5722",
  16: "#ff80ab", 17: "#90caf9", 18: "#8b0000", 19: "#a1887f", 20: "#bcaaa4", 21: "#ffffff", 22: "#607d8b",
};
const DERIVED_NAMES: Record<number, string> = {
  [CAT.ground]: "Ground (detected by app — no codes in file)", [CAT.pole]: "Pole (from dataset type)", [CAT.cable]: "Cable (from dataset type)",
  [CAT.other]: "Not ground (no codes in file)", [CAT.vegetation]: "Vegetation (derived)", [CAT.building]: "Building (derived)", [CAT.noise]: "Noise (derived)",
};
const DERIVED_COLORS: Record<number, string> = { [CAT.ground]: "#8b5a2b", [CAT.pole]: "#f28c28", [CAT.cable]: "#26c6da", [CAT.other]: "#9e9e9e", [CAT.vegetation]: "#3fae3f", [CAT.building]: "#f28c28", [CAT.noise]: "#e53935" };

export interface ClassInfo { name: string; defined: boolean }

/** Standard meaning of a code for a point format; reserved/user codes are reported, not renamed. */
export function asprsClass(code: number, pointFormat: number | undefined): ClassInfo {
  const modern = (pointFormat ?? 0) >= 6;
  const n = (modern ? MODERN : LEGACY)[code];
  if (n) return { name: n, defined: true };
  if (modern && code >= 64) return { name: `User-definable code ${code}`, defined: false };
  return { name: `Code ${code} (reserved in point format ${pointFormat ?? "?"})`, defined: false };
}

export function keyLabel(key: number, pointFormat?: number) {
  return key >= DERIVED_BASE ? DERIVED_NAMES[key - DERIVED_BASE] ?? "Derived" : asprsClass(key, pointFormat).name;
}
export function defaultColor(key: number) {
  return key >= DERIVED_BASE ? DERIVED_COLORS[key - DERIVED_BASE] ?? "#9e9e9e" : DEFAULT_CLASS_COLORS[key] ?? "#b0b0b0";
}

/** Presets list the codes they need; codes absent from the data are reported as missing. */
export const PRESETS = {
  ground: { label: "Ground Only", codes: [2] },
  tower: { label: "Pole/Tower Related", codes: [15] },
  wire: { label: "Wire/Cable Related", codes: [13, 14, 16] },
  vegetation: { label: "Vegetation Only", codes: [3, 4, 5] },
  building: { label: "Buildings Only", codes: [6] },
} as const;
export type PresetId = keyof typeof PRESETS;

/** Count points per class key directly from the classification field. */
export function countKeys(cls: Uint8Array | null, cat: Uint8Array): Map<number, number> {
  const c = new Uint32Array(LUT_SIZE);
  if (cls) for (let i = 0; i < cls.length; i++) c[cls[i]]++;
  else for (let i = 0; i < cat.length; i++) c[DERIVED_BASE + cat[i]]++;
  const m = new Map<number, number>();
  c.forEach((v, k) => { if (v) m.set(k, v); });
  return m;
}

export type MappableCategory = "ground" | "pole" | "cable" | "vegetation" | "building" | "noise" | "other";
