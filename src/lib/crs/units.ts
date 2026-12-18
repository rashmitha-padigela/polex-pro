// Exact rational foot/meter conversions using BigInt arithmetic.
// Never uses rounded floating-point constants:
//   International foot = 0.3048 m = 381 / 1250 m
//   US Survey foot     = 1200 / 3937 m
//   US Survey / Intl   = 500000 / 499999  (exact inverse = 499999 / 500000 = 0.999998)

export interface Rational {
  num: bigint;
  den: bigint;
}

function absBig(n: bigint): bigint {
  return n < 0n ? -n : n;
}

function gcdBig(a: bigint, b: bigint): bigint {
  let x = absBig(a);
  let y = absBig(b);
  while (y !== 0n) {
    const t = x % y;
    x = y;
    y = t;
  }
  return x === 0n ? 1n : x;
}

export function rational(num: bigint, den: bigint): Rational {
  if (den === 0n) throw new RangeError("Denominator cannot be zero");
  const sign = den < 0n ? -1n : 1n;
  const n = num * sign;
  const d = den * sign;
  const g = gcdBig(n, d);
  return { num: n / g, den: d / g };
}

export function mulRational(a: Rational, b: Rational): Rational {
  return rational(a.num * b.num, a.den * b.den);
}

export function divRational(a: Rational, b: Rational): Rational {
  return rational(a.num * b.den, a.den * b.num);
}

/** Parse a finite decimal number or string into an exact Rational. */
export function decimalToRational(value: number | string): Rational {
  const s = typeof value === "number" ? value.toString() : value.trim();
  const m = s.match(/^([+-]?)(\d+)(?:\.(\d+))?(?:[eE]([+-]?\d+))?$/);
  if (!m) throw new RangeError(`Cannot represent "${s}" as exact rational`);
  const neg = m[1] === "-";
  const intPart = m[2] ?? "0";
  const fracPart = m[3] ?? "";
  const exp = m[4] ? Number.parseInt(m[4], 10) : 0;
  const digits = BigInt(intPart + fracPart);
  const netExp = exp - fracPart.length;
  const signed = neg ? -digits : digits;
  if (netExp >= 0) {
    return rational(signed * 10n ** BigInt(netExp), 1n);
  }
  return rational(signed, 10n ** BigInt(-netExp));
}

/** Convert an exact Rational to a fixed-precision decimal string (exact rounding half-to-even/away). */
export function rationalToDecimalString(r: Rational, decimals = 12): string {
  const neg = r.num < 0n;
  const scale = 10n ** BigInt(decimals);
  const scaled = (absBig(r.num) * scale * 2n + r.den) / (r.den * 2n);
  const intPart = scaled / scale;
  const fracPart = (scaled % scale).toString().padStart(decimals, "0").replace(/0+$/, "");
  const body = fracPart ? `${intPart.toString()}.${fracPart}` : intPart.toString();
  return neg && body !== "0" ? `-${body}` : body;
}

export function rationalToNumber(r: Rational, decimals = 15): number {
  return Number(rationalToDecimalString(r, decimals));
}

/** Exact meters per International foot: 0.3048 m = 381 / 1250 m. */
export const INTL_FOOT_TO_METERS: Rational = rational(3048n, 10000n);

/** Exact meters per US Survey foot: 1200 / 3937 m. */
export const US_SURVEY_FOOT_TO_METERS: Rational = rational(1200n, 3937n);

/** Exact International feet per US Survey foot: 500000 / 499999. */
export const US_SURVEY_FOOT_IN_INTL_FEET: Rational = divRational(
  US_SURVEY_FOOT_TO_METERS,
  INTL_FOOT_TO_METERS,
);

/** Exact US Survey feet per International foot: 499999 / 500000 = 0.999998. */
export const INTL_FOOT_IN_US_SURVEY_FEET: Rational = divRational(
  INTL_FOOT_TO_METERS,
  US_SURVEY_FOOT_TO_METERS,
);

export function feetToMetersExact(value: number | string, usSurveyFoot: boolean): number {
  const r = decimalToRational(value);
  const factor = usSurveyFoot ? US_SURVEY_FOOT_TO_METERS : INTL_FOOT_TO_METERS;
  return rationalToNumber(mulRational(r, factor));
}

export function metersToFeetExact(value: number | string, usSurveyFoot: boolean): number {
  const r = decimalToRational(value);
  const factor = usSurveyFoot ? US_SURVEY_FOOT_TO_METERS : INTL_FOOT_TO_METERS;
  return rationalToNumber(divRational(r, factor));
}

export function isUsSurveyFootUnit(unitName: string | undefined | null): boolean {
  if (!unitName) return false;
  const u = unitName.trim().toLowerCase();
  return u === "ftus" || u.includes("us survey foot") || u.includes("us_survey_foot") || u.includes("foot_us") || u.includes("survey foot");
}