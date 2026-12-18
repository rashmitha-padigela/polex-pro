// Built-in Coordinate Reference System catalog, parser, WKT generator, and local proj4 engine.
// Works immediately out of the box with no external CRS server required.

import proj4 from "proj4";
import { registerCrs } from "@/lib/importers/crs";
import { SPCS_NAD27_ZONES, SPCS_NAD83_ZONES, WORLD_CRS_PRESETS, type SpcsZoneEntry } from "./spcs-data";
import type { Bbox, CrsDetails, CrsSummary, PrjIdentifyResponse, TransformResponse } from "./api";
import type { SpatialRefRow } from "./crs.functions";

export interface BuiltInCrsRecord {
  id: string;
  displayLabel: string;
  name: string;
  fips?: string;
  category: "State Plane NAD83" | "State Plane NAD27" | "UTM" | "World" | "EPSG" | "ESRI";
  area_of_use: string;
  bbox: Bbox | null;
  proj4: string;
  wkt1?: string;
  deprecated?: boolean;
}

function extractProjNum(p4: string, key: string): number | null {
  const m = p4.match(new RegExp(`\\+${key}=([+-]?\\d+(?:\\.\\d+)?)`));
  if (!m?.[1]) return null;
  const n = Number(m[1]);
  return Number.isFinite(n) ? n : null;
}

function extractProjStr(p4: string, key: string): string | null {
  const m = p4.match(new RegExp(`\\+${key}=([^\\s]+)`));
  return m?.[1] ?? null;
}

function approxBboxFromProj4(p4: string): Bbox | null {
  const proj = extractProjStr(p4, "proj");
  if (proj === "longlat") return [-180, -90, 180, 90];
  if (proj === "utm") {
    const zone = extractProjNum(p4, "zone");
    if (!zone) return null;
    const west = -180 + (zone - 1) * 6;
    const south = p4.includes("+south") ? -80 : 0;
    const north = p4.includes("+south") ? 0 : 84;
    return [west, south, west + 6, north];
  }
  const lon0 = extractProjNum(p4, "lon_0") ?? extractProjNum(p4, "lonc");
  const lat0 = extractProjNum(p4, "lat_0");
  const lat1 = extractProjNum(p4, "lat_1");
  const lat2 = extractProjNum(p4, "lat_2");
  if (lon0 == null) return null;
  const latCenter =
    lat1 != null && lat2 != null ? (lat1 + lat2) / 2 : lat0 != null ? lat0 + 1.2 : 0;
  return [
    Math.max(-180, lon0 - 3.5),
    Math.max(-85, latCenter - 2.0),
    Math.min(180, lon0 + 3.5),
    Math.min(85, latCenter + 2.0),
  ];
}

function buildSpcsRecords(
  zones: readonly SpcsZoneEntry[],
  datum: "NAD83" | "NAD27",
): BuiltInCrsRecord[] {
  const category = datum === "NAD83" ? "State Plane NAD83" : "State Plane NAD27";
  return zones.map((z) => ({
    id: `EPSG:${z.epsg}`,
    displayLabel: `${z.fips}: ${z.label}`,
    name: `${z.fips}: ${z.label}`,
    fips: z.fips,
    category,
    area_of_use: `USA — ${z.label} (${datum} State Plane, FIPS ${z.fips}, EPSG:${z.epsg})`,
    bbox: approxBboxFromProj4(z.proj4),
    proj4: z.proj4,
  }));
}

function buildUtmRecords(): BuiltInCrsRecord[] {
  const out: BuiltInCrsRecord[] = [];
  for (let z = 1; z <= 60; z++) {
    const p4N = `+proj=utm +zone=${z} +datum=WGS84 +units=m +no_defs`;
    const p4S = `+proj=utm +zone=${z} +south +datum=WGS84 +units=m +no_defs`;
    out.push({
      id: `EPSG:${32600 + z}`,
      displayLabel: `WGS 84 / UTM Zone ${z}N (EPSG:${32600 + z})`,
      name: `WGS 84 / UTM zone ${z}N`,
      category: "UTM",
      area_of_use: `Northern hemisphere ${-180 + (z - 1) * 6}° to ${-180 + z * 6}°`,
      bbox: [-180 + (z - 1) * 6, 0, -180 + z * 6, 84],
      proj4: p4N,
    });
    out.push({
      id: `EPSG:${32700 + z}`,
      displayLabel: `WGS 84 / UTM Zone ${z}S (EPSG:${32700 + z})`,
      name: `WGS 84 / UTM zone ${z}S`,
      category: "UTM",
      area_of_use: `Southern hemisphere ${-180 + (z - 1) * 6}° to ${-180 + z * 6}°`,
      bbox: [-180 + (z - 1) * 6, -80, -180 + z * 6, 0],
      proj4: p4S,
    });
  }
  for (let z = 1; z <= 23; z++) {
    out.push({
      id: `EPSG:${26900 + z}`,
      displayLabel: `NAD83 / UTM Zone ${z}N (EPSG:${26900 + z})`,
      name: `NAD83 / UTM zone ${z}N`,
      category: "UTM",
      area_of_use: `North America ${-180 + (z - 1) * 6}° to ${-180 + z * 6}°`,
      bbox: [-180 + (z - 1) * 6, 14, -180 + z * 6, 84],
      proj4: `+proj=utm +zone=${z} +datum=NAD83 +units=m +no_defs`,
    });
  }
  for (let z = 1; z <= 22; z++) {
    out.push({
      id: `EPSG:${26700 + z}`,
      displayLabel: `NAD27 / UTM Zone ${z}N (EPSG:${26700 + z})`,
      name: `NAD27 / UTM zone ${z}N`,
      category: "UTM",
      area_of_use: `North America (NAD27) ${-180 + (z - 1) * 6}° to ${-180 + z * 6}°`,
      bbox: [-180 + (z - 1) * 6, 14, -180 + z * 6, 84],
      proj4: `+proj=utm +zone=${z} +datum=NAD27 +units=m +no_defs`,
    });
  }
  return out;
}

function buildWorldRecords(): BuiltInCrsRecord[] {
  return WORLD_CRS_PRESETS.map((w) => ({
    id: `EPSG:${w.epsg}`,
    displayLabel: `${w.epsg}: ${w.name}`,
    name: w.name,
    category: "World",
    area_of_use: w.area,
    bbox: approxBboxFromProj4(w.proj4),
    proj4: w.proj4,
  }));
}

export const BUILT_IN_NAD83: BuiltInCrsRecord[] = buildSpcsRecords(SPCS_NAD83_ZONES, "NAD83");
export const BUILT_IN_NAD27: BuiltInCrsRecord[] = buildSpcsRecords(SPCS_NAD27_ZONES, "NAD27");
export const BUILT_IN_UTM: BuiltInCrsRecord[] = buildUtmRecords();
export const BUILT_IN_WORLD: BuiltInCrsRecord[] = buildWorldRecords();

const BY_ID = new Map<string, BuiltInCrsRecord>();
for (const rec of [...BUILT_IN_WORLD, ...BUILT_IN_NAD83, ...BUILT_IN_NAD27, ...BUILT_IN_UTM]) {
  if (!BY_ID.has(rec.id)) BY_ID.set(rec.id, rec);
}

// Dynamic cache for EPSG/ESRI rows loaded from PostGIS spatial_ref_sys or PRJ/Custom input
const DYNAMIC_RECORDS = new Map<string, BuiltInCrsRecord>();

export function cacheDynamicRecord(rec: BuiltInCrsRecord) {
  DYNAMIC_RECORDS.set(rec.id, rec);
  const def = rec.proj4 || rec.wkt1;
  if (def) {
    try { registerCrs(rec.id, def); } catch { /* ignore invalid definition */ }
  }
}

export function getBuiltInRecord(id: string): BuiltInCrsRecord | null {
  const key = id.trim().toUpperCase();
  return DYNAMIC_RECORDS.get(key) ?? BY_ID.get(key) ?? DYNAMIC_RECORDS.get(id) ?? BY_ID.get(id) ?? null;
}

export function rowToRecord(row: SpatialRefRow): BuiltInCrsRecord {
  const id = `${row.auth_name.toUpperCase()}:${row.auth_srid}`;
  const m = row.srtext.match(/(?:PROJCS|GEOGCS|COMPD_CS|GEOCCS|VERT_CS)\["([^"]+)"/);
  const name = m?.[1] ?? id;
  const rec: BuiltInCrsRecord = {
    id,
    displayLabel: `${row.auth_srid}: ${name}`,
    name,
    category: row.auth_name.toUpperCase() === "ESRI" ? "ESRI" : "EPSG",
    area_of_use: `${row.auth_name.toUpperCase()}:${row.auth_srid} — ${name}`,
    bbox: approxBboxFromProj4(row.proj4text),
    proj4: row.proj4text.trim(),
    wkt1: row.srtext.trim(),
    deprecated: /\(deprecated\)/i.test(name),
  };
  cacheDynamicRecord(rec);
  return rec;
}

export function recordToSummary(rec: BuiltInCrsRecord): CrsSummary {
  const isGeo = rec.proj4.includes("+proj=longlat");
  return {
    id: rec.id,
    name: rec.displayLabel,
    type: isGeo ? "GEOGRAPHIC_2D_CRS" : "PROJECTED_CRS",
    deprecated: Boolean(rec.deprecated),
    area_of_use: rec.area_of_use,
    bbox: rec.bbox,
    projection: extractProjStr(rec.proj4, "proj"),
  };
}

const PROJ_METHOD_NAMES: Record<string, string> = {
  lcc: "Lambert Conformal Conic",
  tmerc: "Transverse Mercator",
  omerc: "Hotine Oblique Mercator",
  utm: "Universal Transverse Mercator",
  merc: "Mercator",
  aea: "Albers Equal Area",
  laea: "Lambert Azimuthal Equal Area",
  stere: "Polar / Oblique Stereographic",
  longlat: "Geographic (Latitude / Longitude)",
};

function datumEllipsoid(p4: string): { datum: string; ellpsName: string; a: number; invF: number } {
  const d = extractProjStr(p4, "datum");
  const e = extractProjStr(p4, "ellps");
  if (d === "NAD27" || e === "clrk66") {
    return { datum: "NAD27 (North American Datum 1927)", ellpsName: "Clarke 1866", a: 6378206.4, invF: 294.9786982138982 };
  }
  if (d === "NAD83" || e === "GRS80") {
    return { datum: d === "NAD83" ? "NAD83 (North American Datum 1983)" : "GRS 1980", ellpsName: "GRS 1980", a: 6378137, invF: 298.257222101 };
  }
  if (d === "OSGB36") {
    return { datum: "OSGB 1936", ellpsName: "Airy 1830", a: 6377563.396, invF: 299.3249646 };
  }
  return { datum: d || "WGS 84", ellpsName: "WGS 84", a: 6378137, invF: 298.257223563 };
}

function synthesizeWkt1(rec: BuiltInCrsRecord): string {
  if (rec.wkt1) return rec.wkt1;
  const p4 = rec.proj4;
  const info = datumEllipsoid(p4);
  const geog = `GEOGCS["${info.datum}",DATUM["D_${info.datum.replace(/\s+/g, "_")}",SPHEROID["${info.ellpsName}",${info.a},${info.invF}]],PRIMEM["Greenwich",0],UNIT["Degree",0.0174532925199433]]`;
  const proj = extractProjStr(p4, "proj") ?? "longlat";
  if (proj === "longlat") return geog;
  const units = extractProjStr(p4, "units") ?? "m";
  const unitClause =
    units === "us-ft"
      ? 'UNIT["Foot_US",0.3048006096012192]'
      : units === "ft"
        ? 'UNIT["Foot",0.3048]'
        : 'UNIT["Meter",1.0]';
  const params: string[] = [];
  const add = (label: string, key: string) => {
    const v = extractProjNum(p4, key);
    if (v != null) params.push(`PARAMETER["${label}",${v}]`);
  };
  if (proj === "utm") {
    const zone = extractProjNum(p4, "zone") ?? 1;
    const cm = -183 + zone * 6;
    params.push(
      `PARAMETER["False_Easting",500000]`,
      `PARAMETER["False_Northing",${p4.includes("+south") ? 10000000 : 0}]`,
      `PARAMETER["Central_Meridian",${cm}]`,
      `PARAMETER["Scale_Factor",0.9996]`,
      `PARAMETER["Latitude_Of_Origin",0]`,
    );
    return `PROJCS["${rec.name}",${geog},PROJECTION["Transverse_Mercator"],${params.join(",")},${unitClause}]`;
  }
  add("False_Easting", "x_0");
  add("False_Northing", "y_0");
  add("Central_Meridian", "lon_0");
  add("Latitude_Of_Origin", "lat_0");
  add("Standard_Parallel_1", "lat_1");
  add("Standard_Parallel_2", "lat_2");
  add("Scale_Factor", "k");
  add("Scale_Factor", "k_0");
  const wktMethod = proj === "lcc" ? "Lambert_Conformal_Conic" : proj === "tmerc" ? "Transverse_Mercator" : proj === "omerc" ? "Hotine_Oblique_Mercator" : proj === "merc" ? "Mercator_1SP" : proj;
  return `PROJCS["${rec.name}",${geog},PROJECTION["${wktMethod}"],${params.join(",")},${unitClause}]`;
}

export function buildCrsDetails(rec: BuiltInCrsRecord): CrsDetails {
  const p4 = rec.proj4;
  const proj = extractProjStr(p4, "proj") ?? "longlat";
  const isGeo = proj === "longlat";
  const info = datumEllipsoid(p4);
  const unitsRaw = extractProjStr(p4, "units");
  const unitName = isGeo
    ? "degree"
    : unitsRaw === "us-ft"
      ? "US survey foot"
      : unitsRaw === "ft"
        ? "foot"
        : "metre";
  const unitToMetre = isGeo ? null : unitsRaw === "us-ft" ? 1200 / 3937 : unitsRaw === "ft" ? 0.3048 : 1;

  const parameters: Record<string, { value: number | string; unit: string }> = {};
  const paramKeys: [string, string, string][] = [
    ["lat_0", "Latitude of origin", "deg"],
    ["lon_0", "Central meridian", "deg"],
    ["lonc", "Longitude of center", "deg"],
    ["lat_1", "Standard parallel 1", "deg"],
    ["lat_2", "Standard parallel 2", "deg"],
    ["k", "Scale factor", "1"],
    ["k_0", "Scale factor", "1"],
    ["alpha", "Azimuth", "deg"],
    ["x_0", "False easting", "m"],
    ["y_0", "False northing", "m"],
    ["zone", "UTM zone", ""],
  ];
  for (const [k, label, unit] of paramKeys) {
    const v = extractProjNum(p4, k);
    if (v != null) parameters[label] = { value: Number(v.toFixed(6)), unit };
  }
  if (rec.fips) {
    parameters["State Plane FIPS"] = { value: rec.fips, unit: "" };
  }

  const wkt1 = synthesizeWkt1(rec);
  return {
    id: rec.id,
    name: rec.name,
    type: isGeo ? "GEOGRAPHIC_2D_CRS" : "PROJECTED_CRS",
    datum: info.datum,
    ellipsoid: { name: info.ellpsName, semi_major_m: info.a, inverse_flattening: info.invF },
    axes: isGeo
      ? [
          { name: "Longitude", unit: "degree", unit_to_metre: null },
          { name: "Latitude", unit: "degree", unit_to_metre: null },
        ]
      : [
          { name: "Easting", unit: unitName, unit_to_metre: unitToMetre },
          { name: "Northing", unit: unitName, unit_to_metre: unitToMetre },
        ],
    area_of_use: { name: rec.area_of_use, bbox: rec.bbox },
    projection_method: PROJ_METHOD_NAMES[proj] ?? proj,
    parameters,
    wkt2: wkt1,
    wkt1_esri: wkt1,
    projjson: { id: rec.id, name: rec.name, datum: info.datum, proj4: p4, units: unitName },
    proj_string: p4,
  };
}

/** Return a proj4 string adjusted for US Survey foot vs International foot if applicable. */
export function applyFootUnitToProj4(p4: string, usSurveyFoot: boolean): string {
  if (!p4 || p4.includes("+proj=longlat")) return p4;
  const target = usSurveyFoot ? "+units=us-ft" : "+units=ft";
  if (/\+units=(?:us-ft|ft)\b/.test(p4)) {
    return p4.replace(/\+units=(?:us-ft|ft)\b/, target);
  }
  if (usSurveyFoot && /\+units=m\b/.test(p4)) {
    return p4.replace(/\+units=m\b/, "+units=us-ft");
  }
  return p4;
}

/** Ensure a CRS ID is registered in proj4 for runtime reprojection. */
export function ensureCrsRegistered(id: string, proj4OrWkt?: string | null, usSurveyFoot?: boolean): boolean {
  const trimmed = id?.trim();
  if (!trimmed || trimmed === "UNKNOWN") return false;
  if (trimmed.toUpperCase() === "EPSG:4326") return true;
  const rec = getBuiltInRecord(trimmed);
  const candidates = [proj4OrWkt, rec?.proj4, rec?.wkt1].filter(
    (v): v is string => typeof v === "string" && v.trim().length > 0,
  );
  for (const rawDef of candidates) {
    const clean = rawDef.trim();
    const def =
      clean.startsWith("+proj") && usSurveyFoot !== undefined
        ? applyFootUnitToProj4(clean, usSurveyFoot)
        : clean;
    try {
      registerCrs(trimmed, def);
      proj4("EPSG:4326", trimmed);
      return true;
    } catch {
      // Try next candidate definition if this one cannot compile in proj4.
    }
  }
  try {
    if (!proj4.defs(trimmed)) return false;
    proj4("EPSG:4326", trimmed);
    return true;
  } catch {
    return false;
  }
}

/** Run local proj4 coordinate transformation when no external PROJ API is configured. */
export function localTransformPoints(payload: {
  source_crs: string;
  target_crs: string;
  points: [number, number][];
}): TransformResponse {
  const src = payload.source_crs.trim();
  const dst = payload.target_crs.trim();
  ensureCrsRegistered(src);
  ensureCrsRegistered(dst);
  if (!proj4.defs(src) && !src.startsWith("+proj") && !src.includes("[")) {
    throw new Error(`Source CRS "${src}" is not registered. Select it from the catalog first.`);
  }
  if (!proj4.defs(dst) && !dst.startsWith("+proj") && !dst.includes("[")) {
    throw new Error(`Target CRS "${dst}" is not registered. Select it from the catalog first.`);
  }
  const pts: [number, number][] = payload.points.map(([x, y]) => {
    const res = proj4(src, dst, [x, y]);
    return [Number(res[0]), Number(res[1])];
  });
  const warnings = [];
  const srcDef = String(proj4.defs(src) ?? src);
  const dstDef = String(proj4.defs(dst) ?? dst);
  if ((srcDef.includes("NAD27") && !dstDef.includes("NAD27")) || (!srcDef.includes("NAD27") && dstDef.includes("NAD27"))) {
    warnings.push({
      level: "yellow",
      message: "NAD27 ↔ NAD83/WGS84 transformation uses built-in datum approximation; attach a HARN/NADCON grid shift file for sub-decimeter survey work.",
    });
  }
  return {
    operation: {
      description: `${src} → ${dst} (built-in PROJ4 engine)`,
      accuracy_m: warnings.length ? 1.5 : 0.001,
      grids_needed: [],
      grids_available: true,
    },
    warnings,
    points: pts,
  };
}

/** Parse a WKT (.prj) or PROJ string locally, register it, and find matching built-in codes. */
export function parseLocalPrjOrCustom(text: string): {
  id: string;
  record: BuiltInCrsRecord;
  identify: PrjIdentifyResponse;
} {
  const raw = text.trim();
  if (!raw) throw new Error("Empty PRJ / coordinate system definition.");
  // Validate parseability with proj4
  const testId = `CUSTOM:${Math.abs(
    Array.from(raw).reduce((acc, ch) => ((acc << 5) - acc + ch.charCodeAt(0)) | 0, 0),
  ).toString(36).toUpperCase()}`;
  try {
    proj4.defs(testId, raw);
    // Verify a probe transform compiles cleanly
    proj4(testId, "EPSG:4326");
  } catch (err) {
    throw new Error(`Could not parse WKT/PROJ definition: ${(err as Error).message}`);
  }

  const wktName = raw.match(/(?:PROJCS|GEOGCS|PROJCRS|GEOGCRS)\["([^"]+)"/i)?.[1] ?? null;
  const datumMatch =
    raw.match(/DATUM\["([^"]+)"/i)?.[1] ??
    extractProjStr(raw, "datum") ??
    extractProjStr(raw, "ellps") ??
    null;
  const unitMatches = Array.from(raw.matchAll(/UNIT\["([^"]+)"/gi)).map((m) => m[1] ?? "");
  const projUnit = extractProjStr(raw, "units");
  const units = unitMatches.length ? unitMatches.filter(Boolean) : projUnit ? [projUnit] : [];

  // Match against built-in catalog by EPSG authority tag or name tokens
  const authMatch = raw.match(/AUTHORITY\["EPSG","(\d+)"\]\s*\]\s*$/i);
  const matches: { id: string; confidence: number; name?: string }[] = [];
  if (authMatch?.[1]) {
    const epsgId = `EPSG:${authMatch[1]}`;
    const found = getBuiltInRecord(epsgId);
    matches.push({ id: epsgId, confidence: 1, name: found?.name ?? wktName ?? epsgId });
  } else if (wktName) {
    const tokens = wktName
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, " ")
      .split(" ")
      .filter((t) => t.length > 2 && t !== "nad" && t !== "stateplane" && t !== "fips" && t !== "feet");
    const pool = [...BUILT_IN_NAD83, ...BUILT_IN_NAD27, ...BUILT_IN_WORLD, ...BUILT_IN_UTM];
    for (const r of pool) {
      const hay = `${r.name} ${r.area_of_use}`.toLowerCase();
      const hits = tokens.filter((t) => hay.includes(t)).length;
      if (hits >= Math.max(2, Math.ceil(tokens.length * 0.6))) {
        matches.push({ id: r.id, confidence: Math.min(0.95, hits / Math.max(1, tokens.length)), name: r.displayLabel });
      }
    }
    matches.sort((a, b) => b.confidence - a.confidence);
  }

  const rec: BuiltInCrsRecord = {
    id: testId,
    displayLabel: wktName ? `${testId}: ${wktName}` : testId,
    name: wktName ?? "Custom Coordinate System",
    category: "EPSG",
    area_of_use: wktName ?? "Custom WKT / PROJ definition",
    bbox: approxBboxFromProj4(raw),
    proj4: raw.startsWith("+proj") ? raw : "",
    wkt1: raw.startsWith("+proj") ? undefined : raw,
  };
  cacheDynamicRecord(rec);

  return {
    id: testId,
    record: rec,
    identify: {
      parsed_name: wktName ?? (raw.startsWith("+proj") ? "PROJ string" : "Custom CRS"),
      datum: datumMatch,
      units,
      matches: matches.slice(0, 6),
      best_epsg: matches[0]?.id ?? null,
    },
  };
}