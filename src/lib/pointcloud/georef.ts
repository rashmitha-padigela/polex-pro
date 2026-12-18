// Georeference a point cloud to a GPS-based pole design: project the anchor
// pole's WGS84 position into the cloud's CRS, and derive the rotation from
// grid convergence (the angle between grid north and true north there).

import proj4 from "proj4";
import { normalizeCrs, canProject } from "@/lib/importers/crs";
import type { PoleState } from "@/components/pole-designer/types";
import { designToCloud, US_FT_M } from "./store";

export interface GeorefResult {
  origin: { x: number; y: number; z: number };
  rotation_deg: number;
  units: "m" | "ft" | "usft";
  crsCode: string;
  anchorLabel: string;
  /** Largest horizontal mismatch (ft) between other GPS poles and their placed design positions. */
  maxResidual_ft: number | null;
  scaleFactor: number;
  checkedPoles: number;
}

function validGps(p: PoleState) {
  return p.gpsLat != null && p.gpsLng != null && Number.isFinite(p.gpsLat) && Number.isFinite(p.gpsLng)
    && Math.abs(p.gpsLat!) <= 90 && Math.abs(p.gpsLng!) <= 180;
}

export function crsUnits(code: string): "m" | "ft" | "usft" | null {
  const def = proj4.defs(code) as unknown as { units?: string; to_meter?: number; projName?: string } | undefined;
  if (!def) return null;
  if (def.projName === "longlat") return null;
  if (def.units === "us-ft") return "usft";
  if (def.units === "ft") return "ft";
  if (def.to_meter && Math.abs(def.to_meter - US_FT_M) < 1e-9) return "usft";
  if (def.to_meter && Math.abs(def.to_meter - 0.3048) < 1e-9) return "ft";
  return "m";
}

export function georeferenceFromPoles(poles: PoleState[], crsInput: string, groundZ: number | null): GeorefResult {
  const code = normalizeCrs(crsInput);
  if (!code) throw new Error("Enter the point cloud's coordinate system first (for example EPSG:26911).");
  if (!canProject(code)) throw new Error(`Coordinate system "${crsInput}" is not known. Paste its full definition (WKT or +proj string).`);
  const units = crsUnits(code);
  if (!units) throw new Error("The cloud's coordinate system is geographic (degrees). A projected system in metres or feet is needed.");
  const anchor = poles.find(validGps);
  if (!anchor) throw new Error("No pole has GPS coordinates. Add latitude/longitude to at least one pole.");
  const fwd = (lng: number, lat: number) => proj4("EPSG:4326", code, [lng, lat]) as [number, number];
  const [ax, ay] = fwd(anchor.gpsLng!, anchor.gpsLat!);
  // Grid convergence: direction of true north in grid coordinates.
  const dLat = 0.0005;
  const [nx, ny] = fwd(anchor.gpsLng!, anchor.gpsLat! + dLat);
  const rot = Math.atan2(-(nx - ax), ny - ay);
  // Point scale factor (grid distance / ground distance), reported only.
  const toM = units === "m" ? 1 : units === "usft" ? US_FT_M : 0.3048;
  const phi = ((anchor.gpsLat! + dLat / 2) * Math.PI) / 180;
  const groundM = dLat * (111_132.954 - 559.822 * Math.cos(2 * phi) + 1.175 * Math.cos(4 * phi)); // WGS84 meridian arc, for reporting
  const scaleFactor = (Math.hypot(nx - ax, ny - ay) * toM) / groundM;
  const u = toM / 0.3048;
  // Place the anchor's current design position on its projected coordinate.
  const ex = anchor.layoutX_ft / u, nz = -(anchor.layoutZ_ft ?? 0) / u;
  const c = Math.cos(rot), s = Math.sin(rot);
  const origin = { x: ax - (ex * c - nz * s), y: ay - (ex * s + nz * c), z: groundZ ?? 0 };
  let maxRes: number | null = null, checked = 0;
  for (const p of poles) {
    if (p === anchor || !validGps(p)) continue;
    const [px, py] = fwd(p.gpsLng!, p.gpsLat!);
    const m = designToCloud({ ...origin, rot }, u, p.layoutX_ft, p.layoutZ_ft ?? 0);
    const r = Math.hypot(m.X - px, m.Y - py) * u;
    maxRes = Math.max(maxRes ?? 0, r); checked++;
  }
  return { origin, rotation_deg: (rot * 180) / Math.PI, units, crsCode: code, anchorLabel: anchor.label, maxResidual_ft: maxRes, scaleFactor, checkedPoles: checked };
}
