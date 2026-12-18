// Unit & formatting helpers for clearance text (screen sheet + PDF export).
//
// All internal geometry is stored in decimal feet. These helpers only affect
// how a length is *displayed*: feet-decimal, feet-inches, or meters, with a
// configurable number of decimal places and an optional tolerance suffix
// (measured minus required).

export type UnitSystem = "ft-dec" | "ft-in" | "m";

export interface UnitFormat {
  system: UnitSystem;
  /** Decimal places for the displayed value (0–4). */
  decimals: number;
  /** Append the margin against the NESC requirement, e.g. "(+1.20′)". */
  showTolerance: boolean;
}

export const DEFAULT_UNIT_FORMAT: UnitFormat = {
  system: "ft-dec",
  decimals: 2,
  showTolerance: false,
};

export const UNIT_SYSTEM_LABEL: Record<UnitSystem, string> = {
  "ft-dec": "Feet (decimal)",
  "ft-in": "Feet-inches",
  m: "Meters",
};

const FT_TO_M = 0.3048;

/** Format a length given in decimal feet according to `fmt`. */
export function formatLength(ft: number, fmt: UnitFormat = DEFAULT_UNIT_FORMAT): string {
  const d = Math.max(0, Math.min(4, Math.round(fmt.decimals)));
  if (fmt.system === "m") return `${(ft * FT_TO_M).toFixed(d)} m`;
  if (fmt.system === "ft-in") {
    const sign = ft < 0 ? "-" : "";
    const abs = Math.abs(ft);
    let feet = Math.floor(abs);
    let inches = (abs - feet) * 12;
    // Guard rounding roll-over (11.999" → 12").
    if (Number(inches.toFixed(d)) >= 12) { feet += 1; inches = 0; }
    return `${sign}${feet}\u2032-${inches.toFixed(d)}\u2033`;
  }
  return `${ft.toFixed(d)}\u2032`;
}

/** Signed tolerance against the requirement, e.g. "(+1.20′)". Empty when off. */
export function formatTolerance(
  clearanceFt: number,
  requiredFt: number,
  fmt: UnitFormat = DEFAULT_UNIT_FORMAT,
): string {
  if (!fmt.showTolerance) return "";
  const delta = clearanceFt - requiredFt;
  const sign = delta >= 0 ? "+" : "\u2212";
  return ` (${sign}${formatLength(Math.abs(delta), fmt)})`;
}

/** Measured clearance with optional tolerance suffix. */
export function formatClearance(
  clearanceFt: number,
  requiredFt: number,
  fmt: UnitFormat = DEFAULT_UNIT_FORMAT,
): string {
  return `${formatLength(clearanceFt, fmt)}${formatTolerance(clearanceFt, requiredFt, fmt)}`;
}
