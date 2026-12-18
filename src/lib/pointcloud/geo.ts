// Exact reprojection between a point cloud's CRS and the design's local frame.
// Design frame = east/north feet from the anchor pole's WGS84 GPS (same ECEF
// ENU math as syncPoleLayoutFromGps), north = −Z in the scene.

import proj4 from "proj4";
import { enuFromLatLng } from "@/lib/coordinates";
import { normalizeCrs, canProject, registerCrs } from "@/lib/importers/crs";
import { ensureCrsRegistered } from "@/lib/crs/built-in-catalog";
import { nad83ToWgs84, wgs84ToNad83 } from "./datum";

export interface GeoFrame {
  code: string;                      // proj4 key for the cloud's horizontal CRS
  /** Original WKT or proj4 definition so web workers can register custom/LOCAL frames independently. */
  def?: string;
  ref: { lat: number; lng: number }; // anchor pole GPS
  anchorLayout: { x: number; z: number };
  /** Horizontal datum shift applied between GPS (WGS84) and the cloud datum. */
  datum?: { kind: "nad83_2011"; epoch: number } | null;
}

export interface ParsedCrs {
  horizontal: string | null;     // WKT/proj string usable by proj4
  epsg: string | null;
  name: string | null;
  verticalDatum: string | null;
  verticalUnits: "m" | "ft" | "usft" | null;
}

function bracket(w: string, key: string): string | null {
  const i = w.indexOf(key + "[");
  if (i < 0) return null;
  let d = 0;
  for (let j = i; j < w.length; j++) {
    if (w[j] === "[") d++;
    else if (w[j] === "]") { d--; if (d === 0) return w.slice(i, j + 1); }
  }
  return null;
}

/** Split a (possibly compound) WKT into its horizontal and vertical parts. */
export function parseCrsText(text: string | null | undefined): ParsedCrs {
  const out: ParsedCrs = { horizontal: null, epsg: null, name: null, verticalDatum: null, verticalUnits: null };
  if (!text) return out;
  const t = text.trim();
  if (/^EPSG:\d+$/i.test(t) || t.startsWith("+proj")) { out.horizontal = t; out.epsg = /^EPSG/i.test(t) ? t.toUpperCase() : null; return out; }
  const h = bracket(t, "PROJCS") ?? bracket(t, "PROJCRS") ?? bracket(t, "GEOGCS");
  if (h) {
    out.horizontal = h;
    out.name = h.match(/^\w+\["([^"]+)"/)?.[1] ?? null;
    const auth = [...h.matchAll(/(?:AUTHORITY\["EPSG","(\d+)"\]|ID\["EPSG",(\d+)\])/g)].pop();
    if (auth) out.epsg = `EPSG:${auth[1] ?? auth[2]}`;
  }
  const v = bracket(t, "VERT_CS") ?? bracket(t, "VERTCRS");
  if (v) {
    out.verticalDatum = v.match(/^\w+\["([^"]+)"/)?.[1] ?? null;
    const unit = v.match(/UNIT\["([^"]+)",\s*([\d.]+)/);
    if (unit) {
      const f = Number(unit[2]);
      out.verticalUnits = Math.abs(f - 1200 / 3937) < 1e-6 ? "usft" : Math.abs(f - 0.3048) < 1e-6 ? "ft" : Math.abs(f - 1) < 1e-6 ? "m" : null;
    }
  }
  return out;
}

type Conv = { forward: (p: number[]) => number[]; inverse: (p: number[]) => number[] };
const conv = new Map<string, { defRef: unknown; defText: string | undefined; c: Conv }>();
function converter(code: string, def?: string) {
  if (!canProject(code)) {
    if (def) registerCrs(code, def);
    else ensureCrsRegistered(code);
  }
  const defRef = proj4.defs(code);
  const hit = conv.get(code);
  if (hit && hit.defRef === defRef && hit.defText === def) return hit.c;
  const c = proj4("EPSG:4326", code) as unknown as Conv;
  conv.set(code, { defRef, defText: def, c });
  return c;
}

/** Register a CRS string and return its proj4 key, or throw with a clear reason. */
export function registerCloudCrs(text: string): string {
  const parsed = parseCrsText(text);
  const target = parsed.horizontal ?? text;
  const fallbackEpsg = () => {
    if (parsed.epsg && ensureCrsRegistered(parsed.epsg)) {
      converter(parsed.epsg);
      return parsed.epsg;
    }
    return null;
  };
  let code: string | null = null;
  try {
    code = normalizeCrs(target);
  } catch {
    const ep = fallbackEpsg();
    if (ep) return ep;
  }
  if (!code) {
    const ep = fallbackEpsg();
    if (ep) return ep;
    throw new Error(`Coordinate system "${text.slice(0, 60)}" is not recognised.`);
  }
  if (!canProject(code)) ensureCrsRegistered(code);
  if (!canProject(code)) {
    const ep = fallbackEpsg();
    if (ep) return ep;
    throw new Error(`Coordinate system "${text.slice(0, 60)}" is not recognised.`);
  }
  try {
    const c = converter(code, code.startsWith("LOCAL:") ? target.trim() : undefined); // validates
    const defObj = proj4.defs(code) as unknown as { projName?: string } | undefined;
    const testPt = c.forward([-97.5, 30.3]);
    const isProjectedWkt = /^PROJCRS\[|^PROJCS\[/i.test(target.trim());
    const looksBrokenWkt2 = isProjectedWkt && (!defObj?.projName || defObj.projName === "longlat" || !Number.isFinite(testPt[0]) || !Number.isFinite(testPt[1]) || (Math.abs(testPt[0]!) <= 180 && Math.abs(testPt[1]!) <= 90));
    if (!looksBrokenWkt2) return code;
    const ep = parsed.epsg && parsed.epsg !== code ? fallbackEpsg() : null;
    if (ep) return ep;
    throw new Error(`Coordinate system "${text.slice(0, 60)}" could not be projected.`);
  } catch (err) {
    // WKT2 PROJCRS strings may carry ID["EPSG",code] that proj4 cannot parse directly.
    const ep = parsed.epsg && parsed.epsg !== code ? fallbackEpsg() : null;
    if (ep) return ep;
    throw err;
  }
}

/** Inverse of enuFromLatLng (Newton refinement, sub-millimetre). */
export function latLngFromEnu(east_ft: number, north_ft: number, ref: { lat: number; lng: number }) {
  const mPerDegLat = 111_132.954 - 559.822 * Math.cos((2 * ref.lat * Math.PI) / 180);
  const mPerDegLng = 111_412.84 * Math.cos((ref.lat * Math.PI) / 180);
  let lat = ref.lat + (north_ft * 0.3048) / mPerDegLat;
  let lng = ref.lng + (east_ft * 0.3048) / mPerDegLng;
  for (let k = 0; k < 3; k++) {
    const e = enuFromLatLng(lat, lng, ref);
    lat += ((north_ft - e.north_ft) * 0.3048) / mPerDegLat;
    lng += ((east_ft - e.east_ft) * 0.3048) / mPerDegLng;
  }
  return { lat, lng };
}

export function geoDesignToCloud(g: GeoFrame, x_ft: number, z_ft: number) {
  let { lat, lng } = latLngFromEnu(x_ft - g.anchorLayout.x, -(z_ft - g.anchorLayout.z), g.ref);
  if (g.datum) ({ lat, lng } = wgs84ToNad83(lat, lng, 0, g.datum.epoch));
  const [X, Y] = converter(g.code, g.def).forward([lng, lat]);
  return { X, Y };
}

export function geoCloudToDesign(g: GeoFrame, X: number, Y: number) {
  let [lng, lat] = converter(g.code, g.def).inverse([X, Y]);
  if (g.datum) ({ lat, lng } = nad83ToWgs84(lat, lng, 0, g.datum.epoch));
  const e = enuFromLatLng(lat, lng, g.ref);
  return { x: g.anchorLayout.x + e.east_ft, z: g.anchorLayout.z - e.north_ft, lat, lng };
}

export function cloudToLatLng(code: string, X: number, Y: number) {
  const [lng, lat] = converter(code).inverse([X, Y]);
  return { lat, lng };
}
