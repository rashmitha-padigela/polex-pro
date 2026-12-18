import type { LibraryPart } from "./parts-library";

/** Transcribed public specifications, not supplier CAD or proprietary libraries.
 * Preserve the manufacturer's unit convention and rating name.
 */
export const MANUFACTURER_INSULATORS: LibraryPart[] = [
  {
    id: "ins-hubbell-80s0150k09", category: "insulator",
    name: "Hubbell / Ohio Brass 80S0150K09 — Veri*Lite 15 kV line post",
    props: {
      type: "Line Post Insulator", manufacturer: "Hubbell / Ohio Brass", catalogNumber: "80S0150K09",
      material: "Polymer", profileKind: "polymer-post", mount: "crossarm", orientation: "vertical",
      hanging: "false", height_in: 13, diameter_in: 4.8, sheds: 3, rodDiameter_in: 1.5,
      voltageRating_kV: 15, strength_kN: 12.5, strengthBasis: "Maximum cantilever", cantilever_lb: 2801,
      effectiveLength_in: 13, overallLength_in: 15, fitting: "Universal aluminum clamp / 3/4 inch stud base",
    },
    specs: [
      { label: "Effective mounting length", value: 13, unit: "in" },
      { label: "Overall product length", value: 15, unit: "in" },
      { label: "Shed diameter", value: 4.8, unit: "in" },
      { label: "Sheds", value: 3 },
      { label: "Core rod diameter", value: 1.5, unit: "in" },
      { label: "Voltage class", value: 15, unit: "kV" },
      { label: "Max. cantilever strength", value: 12.5, unit: "kN" },
      { label: "Routine cantilever strength", value: 5.5, unit: "kN" },
    ],
    weight_lb: 6.9, verification: "manufacturer-published",
    source: {
      standard: "Hubbell / Ohio Brass — 80S0150K09",
      url: "https://www.hubbell.com/hubbellpowersystems/en/products/veri-lite-line-post-insulator-sr-15-kv/p/1409407",
      note: "Product specifications accessed 2026-10-14. Mount-to-conductor geometry uses the published effective length (13 in), not the shipping envelope (15 in). Silicone housing, aluminum live end. Shed contour and fitting details schematic.",
    },
  },
  {
    id: "ins-kline-kl15sk", category: "insulator",
    name: "K-Line KL15SK — Silicone 15 kV K-CLAMP line post",
    props: {
      type: "Line Post Insulator", manufacturer: "K-Line Insulators", catalogNumber: "KL15SK",
      material: "Polymer", profileKind: "polymer-post", mount: "crossarm", orientation: "vertical", hanging: "false",
      height_in: 297 / 25.4, sheds: 2, voltageRating_kV: 15,
      strength_kN: 12.5, strengthBasis: "Specified cantilever load", cantilever_lb: 2800,
      specifiedTensile_kN: 22.2, mdcl_kN: 6, fitting: "K-CLAMP / 3/4-10 UNC stud base",
    },
    specs: [
      { label: "Section length (K-CLAMP)", value: 297, unit: "mm" },
      { label: "Shed diameter", value: null, unit: "mm" },
      { label: "Sheds", value: 2 },
      { label: "Voltage class", value: 15, unit: "kV" },
      { label: "Specified cantilever load", value: 12.5, unit: "kN" },
      { label: "Max. design cantilever load", value: 6, unit: "kN" },
      { label: "Specified tensile load", value: 22.2, unit: "kN" },
      { label: "Approx. manufacturer weight", value: 4.1, unit: "kg" },
    ],
    weight_lb: 9, verification: "manufacturer-published",
    source: {
      standard: "K-Line — Catalogue D-LP, page 4, KL15S_ technical data",
      url: "https://k-line.net/wp-content/uploads/2025/01/D-LP_Distribution-Silicone-Insulators-Line-Post-15kV-to-69kV.pdf",
      note: "K suffix selects K-CLAMP. Manufacturer weight is approximate. Diameter is not specified in this table and must be supplied before rendering; no generic diameter is substituted.",
    },
  },
];