import { MANUFACTURER_INSULATORS } from "./manufacturer-insulators";

// Original parts library for crossarms, insulators and guy strand.
//
// Rules (see uploaded engineering brief):
//   * Every value carries its source. Values come only from public standards
//     whose published figures are widely reproduced (ANSI C29.x, ANSI O5.3,
//     ASTM A475). No proprietary component-library files are used.
//   * A value that is not confirmed is left `null` and shown as
//     "Datasheet required" — never filled with a guess.
//   * Each part is an industry class, not a specific manufacturer product.
//     Confirm against the supplier's datasheet before construction use.

export type PartCategory = "crossarm" | "insulator" | "guy";
export type Verification = "standard-published" | "requires-datasheet" | "manufacturer-published";

export interface PartSource {
  standard: string;
  note?: string;
  url?: string;
}

export interface LibraryPart {
  id: string;
  category: PartCategory;
  name: string;
  /** Values written onto the attachment when the part is chosen. */
  props: Record<string, string | number>;
  /** Display fields; null = not confirmed. */
  specs: { label: string; value: number | string | null; unit?: string }[];
  weight_lb: number | null;
  source: PartSource;
  verification: Verification;
}

const ANSI_O53: PartSource = { standard: "ANSI O5.3 (solid sawn wood crossarms)", note: "Nominal 3-5/8 in × 4-5/8 in distribution section." };
const ASTM_A475: PartSource = { standard: "ASTM A475 (zinc-coated steel wire strand)", note: "Extra High Strength (EHS), Class A coating." };
const ANSI_C29_2: PartSource = { standard: "ANSI C29.2 (wet-process porcelain suspension insulators)" };
const ANSI_C29_5: PartSource = { standard: "ANSI C29.5 (wet-process porcelain pin insulators)" };
const ANSI_C29_7: PartSource = { standard: "ANSI C29.7 (wet-process porcelain line post insulators)" };

const woodArm = (len: number, armType: string): LibraryPart => ({
  id: `arm-wood-${len}-${armType.toLowerCase()}`,
  category: "crossarm",
  name: `${len} ft Wood ${armType} Crossarm (3-5/8 × 4-5/8 in)`,
  props: { size_ft: len, thickness_in: 3.625, depth_in: 4.625, material: "Wood", armType },
  specs: [
    { label: "Length", value: len, unit: "ft" },
    { label: "Width", value: 3.625, unit: "in" },
    { label: "Depth", value: 4.625, unit: "in" },
  ],
  weight_lb: null,
  source: ANSI_O53,
  verification: "requires-datasheet",
});

const ehs = (size: string, dia_in: number, rbs_lb: number | null, w_lb_ft: number, strands = 7): LibraryPart => ({
  id: `guy-ehs-${size.replace(/[^0-9]/g, "")}${strands === 7 ? "" : `-${strands}`}`,
  category: "guy",
  name: `${size} EHS Guy Strand (${strands}-wire)`,
  props: { guyWireSize: `${size} EHS${strands === 7 ? "" : ` (${strands}-wire)`}`, guyDiameter_in: dia_in, ...(rbs_lb !== null ? { guyRbs_lb: rbs_lb } : {}), guyWeight_lb_per_ft: w_lb_ft, guyStranding: strands },
  specs: [
    { label: "Diameter", value: dia_in, unit: "in" },
    { label: "Rated breaking strength", value: rbs_lb, unit: "lb" },
    { label: "Weight", value: w_lb_ft, unit: "lb/ft" },
  ],
  weight_lb: null,
  source: { ...ASTM_A475, url: "https://www.bekaert.com/content/dam/corporate/en/product-catalog/pdfs/Guy%20Strand%20Datasheet%20(US).pdf", note: `${strands}-wire EHS from the published Bekaert strand table; ambiguous entries require a product datasheet.` },
  verification: rbs_lb === null ? "requires-datasheet" : "standard-published",
});

export const PARTS_LIBRARY: LibraryPart[] = [
  ...MANUFACTURER_INSULATORS,
  woodArm(8, "Tangent"),
  woodArm(10, "Tangent"),
  woodArm(8, "Dead-End"),
  woodArm(10, "Dead-End"),

  {
    id: "ins-ansi-55-5", category: "insulator", name: "ANSI 55-5 Porcelain Pin Insulator",
    props: { type: "Pin Insulator", ansiClass: "55-5", material: "Porcelain", cantilever_lb: 2500 },
    specs: [{ label: "ANSI class", value: "55-5" }, { label: "Cantilever strength", value: 2500, unit: "lb" }, { label: "Dry flashover", value: null, unit: "kV" }],
    weight_lb: null, source: ANSI_C29_5, verification: "requires-datasheet",
  },
  {
    id: "ins-ansi-57-1", category: "insulator", name: "ANSI 57-1 Porcelain Line Post",
    props: { type: "Post Insulator", ansiClass: "57-1", material: "Porcelain", cantilever_lb: 2800 },
    specs: [{ label: "ANSI class", value: "57-1" }, { label: "Cantilever strength", value: 2800, unit: "lb" }],
    weight_lb: null, source: ANSI_C29_7, verification: "requires-datasheet",
  },
  {
    id: "ins-ansi-52-3", category: "insulator", name: "ANSI 52-3 Suspension Bell (ball & socket)",
    props: { type: "Suspension Insulator", ansiClass: "52-3", material: "Porcelain", mechanicalRating_lb: 15000, unitSpacing_in: 5.75, diskDiameter_in: 10 },
    specs: [{ label: "ANSI class", value: "52-3" }, { label: "M&E rating", value: 15000, unit: "lb" }, { label: "Unit spacing", value: 5.75, unit: "in" }, { label: "Disk diameter", value: 10, unit: "in" }],
    weight_lb: null, source: ANSI_C29_2, verification: "standard-published",
  },
  {
    id: "ins-ansi-52-5", category: "insulator", name: "ANSI 52-5 Suspension Bell (ball & socket)",
    props: { type: "Suspension Insulator", ansiClass: "52-5", material: "Porcelain", mechanicalRating_lb: 25000, unitSpacing_in: 5.75, diskDiameter_in: 10 },
    specs: [{ label: "ANSI class", value: "52-5" }, { label: "M&E rating", value: 25000, unit: "lb" }, { label: "Unit spacing", value: 5.75, unit: "in" }, { label: "Disk diameter", value: 10, unit: "in" }],
    weight_lb: null, source: ANSI_C29_2, verification: "standard-published",
  },

  ehs("3/16\"", 0.1875, 3990, 0.073),
  ehs("7/32\"", 0.21875, 5400, 0.098),
  ehs("1/4\"", 0.25, 6650, 0.121),
  ehs("9/32\"", 0.28125, 8950, 0.164),
  ehs("5/16\"", 0.3125, 11200, 0.205),
  ehs("3/8\"", 0.375, 15400, 0.273),
  ehs("7/16\"", 0.4375, 20800, 0.399),
  ehs("1/2\"", 0.5, 26900, 0.517),
  ehs("1/2\"", 0.5, 26700, 0.504, 19),
  // Supplier table prints an ambiguous 3,500 lb for 9/16 seven-wire: do not silently correct it.
  ehs("9/16\"", 0.5625, null, 0.671),
  ehs("9/16\"", 0.5625, 33700, 0.637, 19),
  ehs("5/8\"", 0.625, 42400, 0.813),
  ehs("5/8\"", 0.625, 40200, 0.796, 19),
  ehs("3/4\"", 0.75, 58300, 1.155, 19),
  ehs("7/8\"", 0.875, 79700, 1.581, 19),
  ehs("1\"", 1, 104500, 2.073, 19),
];

// ---- User-added parts (company library), stored in this browser. ----
const CUSTOM_KEY = "poleshight-custom-parts";

export function loadCustomParts(): LibraryPart[] {
  if (typeof window === "undefined") return [];
  try {
    const v = JSON.parse(window.localStorage.getItem(CUSTOM_KEY) || "[]");
    return Array.isArray(v) ? v : [];
  } catch { return []; }
}

export function saveCustomParts(parts: LibraryPart[]): void {
  window.localStorage.setItem(CUSTOM_KEY, JSON.stringify(parts));
}

export function allParts(): LibraryPart[] {
  return [...PARTS_LIBRARY, ...loadCustomParts()];
}

export function partsFor(category: PartCategory): LibraryPart[] {
  return allParts().filter((p) => p.category === category);
}

export function findPart(id: string | undefined | null): LibraryPart | undefined {
  return id ? allParts().find((p) => p.id === id) : undefined;
}

/** Props to write on the attachment for a chosen part, including provenance. */
export function partProps(part: LibraryPart): Record<string, string | number> {
  return {
    ...(part.verification === "manufacturer-published" ? {
      height_in: "", diameter_in: "", sheds: "", voltageRating_kV: "", strength_kN: "", weight_lb: "",
    } : {}),
    ...part.props,
    partId: part.id,
    partSource: part.source.standard,
    partVerification: part.verification,
    ...(part.source.url ? { partSourceUrl: part.source.url } : {}),
    ...(part.weight_lb != null ? { weight_lb: part.weight_lb } : {}),
  };
}
