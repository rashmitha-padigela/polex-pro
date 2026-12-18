/**
 * Single shared coordinate transformation module for Smart Corridor.
 * Master location is always full-precision WGS84 (Latitude, Longitude).
 * All 2D map, 3D scene, status bar, basemap tile, and export conversions
 * flow through createCorridorProjection() backed by proj4.
 */
import proj4 from "proj4";
import { latLngFromEnu } from "@/lib/pointcloud/geo";
import { ensureCrsRegistered } from "@/lib/crs/built-in-catalog";
import { feetToMetersExact, isUsSurveyFootUnit, metersToFeetExact } from "@/lib/crs/units";
import type { ProjectCrsConfig } from "@/lib/crs/persistence";

export type CorridorLinearUnit = "m" | "ft" | "usft";
export type VerticalDatumId = "NAVD88" | "WGS84 Ellipsoid" | "NGVD29" | "Local";

export interface ProjectedPoint {
  easting: number;
  northing: number;
}

export interface ScenePointFt {
  x_ft: number;
  z_ft: number;
}

export interface CorridorProjection {
  crs: ProjectCrsConfig;
  unit: CorridorLinearUnit;
  unitLabel: string;
  verticalDatum: VerticalDatumId;
  combinedFactor: number;
  originLatLng: { lat: number; lng: number };
  originProjected: ProjectedPoint;
  latLngToProjected: (lat: number, lng: number) => ProjectedPoint;
  projectedToLatLng: (easting: number, northing: number) => { lat: number; lng: number };
  latLngToSceneFt: (lat: number, lng: number) => ScenePointFt;
  sceneFtToLatLng: (x_ft: number, z_ft: number) => { lat: number; lng: number };
  projectedToSceneFt: (easting: number, northing: number) => ScenePointFt;
  sceneFtToProjected: (x_ft: number, z_ft: number) => ProjectedPoint;
  toMeters: (valInCrsUnits: number) => number;
  fromMeters: (meters: number) => number;
  toIntlFeet: (valInCrsUnits: number) => number;
  fromIntlFeet: (feet: number) => number;
  webMercatorTileCornersToSceneFt: (z: number, tx: number, ty: number) => {
    nw: ScenePointFt;
    ne: ScenePointFt;
    sw: ScenePointFt;
    se: ScenePointFt;
  };
}

const M_TO_INTL_FT = 1 / 0.3048;
const US_FT_TO_M = 1200 / 3937;

export function resolveLinearUnit(crs: ProjectCrsConfig): CorridorLinearUnit {
  const u = (crs.units || "").trim().toLowerCase();
  if (crs.us_survey_foot || isUsSurveyFootUnit(u)) return "usft";
  if (u === "ft" || u === "foot" || u === "feet" || u.includes("international foot")) return "ft";
  return "m";
}

export function linearUnitLabel(unit: CorridorLinearUnit): string {
  if (unit === "usft") return "US Survey ft";
  if (unit === "ft") return "ft";
  return "m";
}

/** Auto-suggest the WGS84 UTM zone CRS for a given Latitude / Longitude. */
export function suggestUtmCrs(lat: number, lng: number): ProjectCrsConfig {
  const clampedLng = Number.isFinite(lng) ? Math.max(-180, Math.min(180, lng)) : -86.1581;
  const clampedLat = Number.isFinite(lat) ? Math.max(-80, Math.min(84, lat)) : 39.7684;
  const zone = Math.min(60, Math.max(1, Math.floor((clampedLng + 180) / 6) + 1));
  const north = clampedLat >= 0;
  const epsg = `${north ? 32600 + zone : 32700 + zone}`;
  const id = `EPSG:${epsg}`;
  const proj4Str = `+proj=utm +zone=${zone} ${north ? "" : "+south "}+datum=WGS84 +units=m +no_defs`;
  return {
    id,
    name: `WGS 84 / UTM zone ${zone}${north ? "N" : "S"}`,
    units: "metre",
    us_survey_foot: false,
    grid_file_id: null,
    wkt2: null,
    proj4: proj4Str,
    category: "UTM",
  };
}

/** Convert Web Mercator tile index (z, x, y) to WGS84 Latitude / Longitude at its NW corner. */
export function tileToLatLng(z: number, tx: number, ty: number): { lat: number; lng: number } {
  const n = 2 ** z;
  const lng = (tx / n) * 360 - 180;
  const latRad = Math.atan(Math.sinh(Math.PI * (1 - (2 * ty) / n)));
  const lat = (latRad * 180) / Math.PI;
  return { lat, lng };
}

/** Convert WGS84 Latitude / Longitude to fractional Web Mercator tile coordinates at zoom z. */
export function latLngToTile(lat: number, lng: number, z: number): { tx: number; ty: number } {
  const n = 2 ** z;
  const latRad = (Math.max(-85.05112878, Math.min(85.05112878, lat)) * Math.PI) / 180;
  const tx = ((lng + 180) / 360) * n;
  const ty = ((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2) * n;
  return { tx, ty };
}

function ensureRegistered(crs: ProjectCrsConfig): string {
  const unit = resolveLinearUnit(crs);
  const footArg = unit === "m" ? undefined : unit === "usft";
  if (crs.id && crs.id !== "UNKNOWN") {
    if (ensureCrsRegistered(crs.id, crs.proj4 || crs.wkt2, footArg)) return crs.id;
  }
  if (crs.proj4 && crs.proj4.trim()) {
    try {
      proj4("EPSG:4326", crs.proj4.trim());
      return crs.proj4.trim();
    } catch {
      // fall back below
    }
  }
  throw new Error("Selected CRS cannot be projected. Choose a valid EPSG or projection definition.");
}

/**
 * Create the single shared coordinate projection for a corridor workspace.
 * 3D scene local feet use East = +X, North = -Z relative to project origin to prevent float jitter.
 */
export function createCorridorProjection(
  crs: ProjectCrsConfig,
  originLatLng: { lat: number; lng: number },
  verticalDatum: VerticalDatumId = "NAVD88",
  suppliedCombinedFactor?: number,
): CorridorProjection {
  if (suppliedCombinedFactor != null && (!Number.isFinite(suppliedCombinedFactor) || suppliedCombinedFactor <= 0)) throw new Error("Combined grid-to-ground factor must be positive.");
  if (crs.grid_file_id) throw new Error("This CRS requires a grid shift that is not registered for the corridor. Resolve the grid before applying it.");
  const activeCrs = crs.id === "EPSG:4326" || crs.id === "UNKNOWN"
    ? suggestUtmCrs(originLatLng.lat, originLatLng.lng)
    : crs;
  const unit = resolveLinearUnit(activeCrs);
  const targetCode = ensureRegistered(activeCrs);
  const conv = proj4("EPSG:4326", targetCode);

  const toMeters = (val: number) =>
    unit === "m" ? val : unit === "usft" ? feetToMetersExact(val, true) : feetToMetersExact(val, false);
  const fromMeters = (m: number) =>
    unit === "m" ? m : unit === "usft" ? metersToFeetExact(m, true) : metersToFeetExact(m, false);
  const toIntlFeet = (val: number) =>
    unit === "ft" ? val : unit === "usft" ? val * (US_FT_TO_M * M_TO_INTL_FT) : val * M_TO_INTL_FT;
  const fromIntlFeet = (ft: number) =>
    unit === "ft" ? ft : unit === "usft" ? ft / (US_FT_TO_M * M_TO_INTL_FT) : ft * 0.3048;

  const latLngToProjected = (lat: number, lng: number): ProjectedPoint => {
    if (!Number.isFinite(lat) || Math.abs(lat) > 90 || !Number.isFinite(lng) || Math.abs(lng) > 180) throw new Error("Invalid Latitude or Longitude.");
    const [easting, northing] = conv.forward([lng, lat]);
    if (easting == null || northing == null || !Number.isFinite(easting) || !Number.isFinite(northing)) throw new Error("Coordinate falls outside this projection.");
    return { easting, northing };
  };

  const projectedToLatLng = (easting: number, northing: number): { lat: number; lng: number } => {
    const [lng, lat] = conv.inverse([easting, northing]);
    if (lat == null || lng == null || !Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) throw new Error("Projected coordinates are outside valid bounds.");
    return { lat, lng };
  };

  const originProjected = latLngToProjected(originLatLng.lat, originLatLng.lng);
  // Local projection point scale from a 10 m ECEF-ENU baseline. An entered survey
  // combined factor takes precedence; unknown orthometric/geoid heights are not inferred.
  const baselineFt = 10 / 0.3048;
  const eastLL = latLngFromEnu(baselineFt, 0, originLatLng);
  const northLL = latLngFromEnu(0, baselineFt, originLatLng);
  const east = latLngToProjected(eastLL.lat, eastLL.lng), north = latLngToProjected(northLL.lat, northLL.lng);
  const pointScale = (Math.hypot(toMeters(east.easting - originProjected.easting), toMeters(east.northing - originProjected.northing)) + Math.hypot(toMeters(north.easting - originProjected.easting), toMeters(north.northing - originProjected.northing))) / 20;
  const combinedFactor = suppliedCombinedFactor ?? pointScale;
  if (!Number.isFinite(combinedFactor) || combinedFactor <= 0) throw new Error("Projection point scale cannot be resolved.");

  const projectedToSceneFt = (easting: number, northing: number): ScenePointFt => ({
    x_ft: toIntlFeet(easting - originProjected.easting) / combinedFactor,
    z_ft: -toIntlFeet(northing - originProjected.northing) / combinedFactor,
  });

  const sceneFtToProjected = (x_ft: number, z_ft: number): ProjectedPoint => ({
    easting: originProjected.easting + fromIntlFeet(x_ft * combinedFactor),
    northing: originProjected.northing + fromIntlFeet(-z_ft * combinedFactor),
  });

  const latLngToSceneFt = (lat: number, lng: number): ScenePointFt => {
    const p = latLngToProjected(lat, lng);
    return projectedToSceneFt(p.easting, p.northing);
  };

  const sceneFtToLatLng = (x_ft: number, z_ft: number): { lat: number; lng: number } => {
    const p = sceneFtToProjected(x_ft, z_ft);
    return projectedToLatLng(p.easting, p.northing);
  };

  const webMercatorTileCornersToSceneFt = (z: number, tx: number, ty: number) => {
    const nwLL = tileToLatLng(z, tx, ty);
    const neLL = tileToLatLng(z, tx + 1, ty);
    const swLL = tileToLatLng(z, tx, ty + 1);
    const seLL = tileToLatLng(z, tx + 1, ty + 1);
    return {
      nw: latLngToSceneFt(nwLL.lat, nwLL.lng),
      ne: latLngToSceneFt(neLL.lat, neLL.lng),
      sw: latLngToSceneFt(swLL.lat, swLL.lng),
      se: latLngToSceneFt(seLL.lat, seLL.lng),
    };
  };

  return {
    crs: activeCrs,
    unit,
    unitLabel: linearUnitLabel(unit),
    verticalDatum,
    combinedFactor,
    originLatLng,
    originProjected,
    latLngToProjected,
    projectedToLatLng,
    latLngToSceneFt,
    sceneFtToLatLng,
    projectedToSceneFt,
    sceneFtToProjected,
    toMeters,
    fromMeters,
    toIntlFeet,
    fromIntlFeet,
    webMercatorTileCornersToSceneFt,
  };
}

/** Format WGS84 coordinate at full 8-decimal precision (never rounded in storage). */
export function formatLatLng(v: number | null | undefined, decimals = 8): string {
  return v == null || !Number.isFinite(v) ? "—" : v.toFixed(decimals);
}

/** Format projected Easting/Northing coordinate to 3 decimals (millimeter precision). */
export function formatProjected(v: number | null | undefined, decimals = 3): string {
  return v == null || !Number.isFinite(v) ? "—" : v.toFixed(decimals);
}

/** True 3D distance in feet between two poles using projected coordinates + elevations. */
export function distance3DFt(
  a: { lat: number; lng: number; groundElev_ft: number | null },
  b: { lat: number; lng: number; groundElev_ft: number | null },
  proj: CorridorProjection,
): { horizontal_ft: number; length3D_ft: number } {
  const pa = proj.latLngToSceneFt(a.lat, a.lng);
  const pb = proj.latLngToSceneFt(b.lat, b.lng);
  const horiz = Math.hypot(pb.x_ft - pa.x_ft, pb.z_ft - pa.z_ft);
  const dz = a.groundElev_ft != null && b.groundElev_ft != null ? b.groundElev_ft - a.groundElev_ft : 0;
  return { horizontal_ft: horiz, length3D_ft: Math.hypot(horiz, dz) };
}