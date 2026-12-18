// Shared geographic coordinate parsing and validation for Excel & CSV imports.
// Follows Google Maps convention ("Latitude, Longitude") and GIS convention
// (X = Longitude, Y = Latitude) without ever interchanging Latitude/Longitude.

export type CoordinateFormat = "separate" | "combined" | "xy";

export type CoordinateParseResult =
  | { ok: true; lat: number; lng: number }
  | { ok: false; error: string };

export interface ResolvedRowCoordinate {
  lat?: number;
  lng?: number;
  x?: number;
  y?: number;
  format?: CoordinateFormat;
  error?: string;
}

const STRICT_NUMBER_RE = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/;

/** Parse a strictly numeric decimal value while preserving full precision. */
export function parseStrictNumber(raw: string | number | null | undefined): number | null {
  if (raw == null) return null;
  if (typeof raw === "number") return Number.isFinite(raw) ? raw : null;
  const s = String(raw).trim();
  if (!s || !STRICT_NUMBER_RE.test(s)) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

/** Validate geographic bounds: Latitude [-90, 90], Longitude [-180, 180]. */
export function validateGeographicCoordinate(lat: number, lng: number): string | null {
  if (!Number.isFinite(lat) || lat < -90 || lat > 90) {
    return `Latitude ${lat} is out of valid range (-90 to +90).`;
  }
  if (!Number.isFinite(lng) || lng < -180 || lng > 180) {
    return `Longitude ${lng} is out of valid range (-180 to +180).`;
  }
  return null;
}

function parseDmsPair(raw: string): CoordinateParseResult | null {
  if (!/[°'"]/.test(raw)) return null;
  const m = raw.match(
    /^\s*([+-]?\d+)[°d:\s]+(\d+)['m:\s]+([\d.]+)["s]?\s*([NSns])?\s*[,;\s]+\s*([+-]?\d+)[°d:\s]+(\d+)['m:\s]+([\d.]+)["s]?\s*([EWew])?\s*$/,
  );
  if (!m) return { ok: false, error: `Invalid DMS coordinate format "${raw}".` };
  const toDd = (d: string, min: string, sec: string, hemi?: string) => {
    const val = Math.abs(Number(d)) + Number(min) / 60 + Number(sec) / 3600;
    const neg = Number(d) < 0 || /[swSW]/.test(hemi ?? "");
    return neg ? -val : val;
  };
  const lat = toDd(m[1]!, m[2]!, m[3]!, m[4]);
  const lng = toDd(m[5]!, m[6]!, m[7]!, m[8]);
  const err = validateGeographicCoordinate(lat, lng);
  return err ? { ok: false, error: err } : { ok: true, lat, lng };
}

/**
 * Parse a combined Google Maps coordinate string: "17.385044, 78.486671".
 * First value = Latitude, second value = Longitude. Never swaps values.
 */
export function parseGoogleMapsCoordinate(raw: string): CoordinateParseResult {
  const trimmed = String(raw ?? "").trim();
  if (!trimmed) return { ok: false, error: "Empty coordinate value." };

  const dms = parseDmsPair(trimmed);
  if (dms) return dms;

  if (!trimmed.includes(",")) {
    return { ok: false, error: `Invalid coordinate format "${trimmed}" — expected "Latitude, Longitude".` };
  }

  const parts = trimmed.split(",").map((p) => p.trim());
  if (parts.length > 2) {
    return { ok: false, error: `Extra comma-separated values in "${trimmed}" — expected exactly "Latitude, Longitude".` };
  }
  const [latStr, lngStr] = parts;
  if (!latStr || !lngStr) {
    return { ok: false, error: `Missing latitude or longitude in "${trimmed}".` };
  }

  const lat = parseStrictNumber(latStr);
  const lng = parseStrictNumber(lngStr);
  if (lat == null || lng == null) {
    return { ok: false, error: `Non-numeric coordinate value in "${trimmed}".` };
  }

  const rangeErr = validateGeographicCoordinate(lat, lng);
  if (rangeErr) return { ok: false, error: rangeErr };

  return { ok: true, lat, lng };
}

export interface RowCoordinateInput {
  combined?: string;
  latRaw?: string;
  lngRaw?: string;
  xRaw?: string;
  yRaw?: string;
  /** Optional CRS code; when geographic (or omitted), X/Y are validated as Lon/Lat. */
  crs?: string;
}

export function isGeographicCrs(crs?: string): boolean {
  if (!crs) return true;
  const c = crs.trim().toUpperCase();
  return c === "EPSG:4326" || c === "EPSG:4269" || c === "WGS84" || c === "NAD83";
}

/**
 * Resolve coordinates for an imported row across all 3 supported formats:
 *  1. Combined Google Maps column: "Latitude, Longitude"
 *  2. Separate Latitude and Longitude columns
 *  3. GIS X / Y columns (X = Longitude, Y = Latitude)
 */
export function resolveRowCoordinates(input: RowCoordinateInput): ResolvedRowCoordinate {
  const combined = (input.combined ?? "").trim();
  const latRaw = (input.latRaw ?? "").trim();
  const lngRaw = (input.lngRaw ?? "").trim();
  const xRaw = (input.xRaw ?? "").trim();
  const yRaw = (input.yRaw ?? "").trim();

  // Format 2: Combined Google Maps coordinates column
  if (combined) {
    const parsed = parseGoogleMapsCoordinate(combined);
    if (!parsed.ok) return { format: "combined", error: parsed.error };
    return { lat: parsed.lat, lng: parsed.lng, format: "combined" };
  }

  // Format 1: Separate Latitude & Longitude columns
  // Also gracefully parse if a user pasted "lat, lng" into the Latitude cell alone.
  if (latRaw || lngRaw) {
    if (latRaw.includes(",") && !lngRaw) {
      const parsed = parseGoogleMapsCoordinate(latRaw);
      if (!parsed.ok) return { format: "combined", error: parsed.error };
      return { lat: parsed.lat, lng: parsed.lng, format: "combined" };
    }
    if (!latRaw) return { format: "separate", error: "Missing latitude value." };
    if (!lngRaw) return { format: "separate", error: "Missing longitude value." };
    const lat = parseStrictNumber(latRaw);
    const lng = parseStrictNumber(lngRaw);
    if (lat == null) return { format: "separate", error: `Non-numeric latitude "${latRaw}".` };
    if (lng == null) return { format: "separate", error: `Non-numeric longitude "${lngRaw}".` };
    const rangeErr = validateGeographicCoordinate(lat, lng);
    if (rangeErr) return { format: "separate", error: rangeErr };
    return { lat, lng, format: "separate" };
  }

  // Format 3: GIS X / Y columns (X = Longitude, Y = Latitude)
  if (xRaw || yRaw) {
    if (!xRaw) return { format: "xy", error: "Missing X (Longitude) value." };
    if (!yRaw) return { format: "xy", error: "Missing Y (Latitude) value." };
    const x = parseStrictNumber(xRaw);
    const y = parseStrictNumber(yRaw);
    if (x == null) return { format: "xy", error: `Non-numeric X coordinate "${xRaw}".` };
    if (y == null) return { format: "xy", error: `Non-numeric Y coordinate "${yRaw}".` };
    if (isGeographicCrs(input.crs)) {
      const rangeErr = validateGeographicCoordinate(y, x);
      if (rangeErr) return { format: "xy", x, y, error: rangeErr };
      return { lat: y, lng: x, x, y, format: "xy" };
    }
    return { x, y, format: "xy" };
  }

  return {};
}