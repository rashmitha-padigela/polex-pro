// Coordinate matching between a point cloud and the GPS-based design, plus the
// alignment status shown to the user. Nothing is shifted to "make it fit":
// either the CRS is known and points are reprojected exactly, or the user is
// asked for input.

import type { PoleState } from "@/components/pole-designer/types";
import { parseCrsText, registerCloudCrs, geoCloudToDesign, type GeoFrame } from "./geo";
import { crsUnits } from "./georef";
import { decimalYear, isUsNad83 } from "./datum";
import type { Dataset, Settings } from "./store";
import { getBuiltInRecord } from "@/lib/crs/built-in-catalog";
import { loadProjectCrsConfig } from "@/lib/crs/persistence";

export type AlignStatus = "ALIGNED" | "WARNING" | "NEEDS INPUT" | "FAILED";

export interface AlignmentReport {
  status: AlignStatus;
  messages: string[];
  sourceCrs: string | null;
  sourceEpsg: string | null;
  crsFrom: "file" | "user" | null;
  target: string;
  method: string;
  horizontalUnits: string | null;
  verticalUnits: string | null;
  verticalDatum: string | null;
  originalBbox: { minX: number; minY: number; maxX: number; maxY: number; minZ: number; maxZ: number } | null;
  latLngBbox: { south: number; west: number; north: number; east: number } | null;
  designBbox: { minX: number; maxX: number; minZ: number; maxZ: number } | null;
  uncertainty: string;
}

const UNIT_LABEL = { m: "metres", ft: "international feet", usft: "US survey feet" } as const;

export function anchorPole(poles: PoleState[]) {
  return poles.find((p) => p.gpsLat != null && p.gpsLng != null && Number.isFinite(p.gpsLat) && Number.isFinite(p.gpsLng)
    && Math.abs(p.gpsLat!) <= 90 && Math.abs(p.gpsLng!) <= 180) ?? null;
}

/** Resolve the CRS for the loaded datasets: file declaration first, then the user's entry. */
export function resolveCloudCrs(datasets: Dataset[], userCrs: string) {
  const declared = datasets.map((d) => d.crs).find((c) => c && !c.startsWith("GeoTIFF")) ?? null;
  const text = declared ?? (userCrs.trim() || null);
  return { text, from: declared ? ("file" as const) : text ? ("user" as const) : null, parsed: parseCrsText(text) };
}

/** Build an exact reprojection frame, or throw a user-readable reason. */
export function buildGeoFrame(poles: PoleState[], datasets: Dataset[], userCrs: string): { frame: GeoFrame; units: Settings["units"] } {
  const { parsed, text } = resolveCloudCrs(datasets, userCrs);
  if (!parsed.horizontal) throw new Error("The point cloud's coordinate system is unknown. Enter it (e.g. EPSG:2229) or use manual alignment with control points.");
  const code = registerCloudCrs(parsed.horizontal);
  const hu = crsUnits(code);
  if (!hu) throw new Error("Geographic (degree) point clouds are not supported yet — a projected coordinate system is required.");
  const a = anchorPole(poles);
  if (!a) throw new Error("No pole has GPS coordinates, so the design has no real-world position to match.");
  const activeCfg = loadProjectCrsConfig();
  const catalogRec = getBuiltInRecord(code);
  const workerDef = code.startsWith("LOCAL:")
    ? parsed.horizontal.trim()
    : activeCfg?.id === code && (activeCfg.proj4 || activeCfg.wkt2)
      ? (activeCfg.proj4 || activeCfg.wkt2)!
      : catalogRec?.proj4 || catalogRec?.wkt1 || undefined;
  return { frame: { code, ...(workerDef ? { def: workerDef } : {}), ref: { lat: a.gpsLat!, lng: a.gpsLng! }, anchorLayout: { x: a.layoutX_ft, z: a.layoutZ_ft ?? 0 },
    datum: isUsNad83(text) ? { kind: "nad83_2011", epoch: +decimalYear().toFixed(3) } : null }, units: parsed.verticalUnits ?? hu };
}

export function alignmentReport(poles: PoleState[], datasets: Dataset[], settings: Settings): AlignmentReport {
  const r = resolveCloudCrs(datasets, settings.crs);
  const msgs: string[] = [];
  const base: AlignmentReport = {
    status: "NEEDS INPUT", messages: msgs, sourceCrs: r.parsed.name ?? r.parsed.epsg ?? (r.text ? r.text.slice(0, 60) : null), sourceEpsg: r.parsed.epsg,
    crsFrom: r.from, target: "Design frame: WGS84 GPS of the anchor pole → local east/north feet",
    method: settings.geo ? "Exact reprojection with PROJ (proj4js) through WGS84 latitude/longitude, then the design's ECEF east/north frame" : "Manual offset + rotation (no coordinate system)",
    horizontalUnits: null, verticalUnits: UNIT_LABEL[settings.units], verticalDatum: r.parsed.verticalDatum ?? (settings.verticalDatum || null),
    originalBbox: null, latLngBbox: null, designBbox: null,
    uncertainty: "Unknown",
  };
  if (!datasets.length) { msgs.push("No point cloud loaded."); return base; }
  const b = datasets.reduce((acc, d) => ({
    minX: Math.min(acc.minX, d.bounds.minX), minY: Math.min(acc.minY, d.bounds.minY), maxX: Math.max(acc.maxX, d.bounds.maxX),
    maxY: Math.max(acc.maxY, d.bounds.maxY), minZ: Math.min(acc.minZ, d.bounds.minZ), maxZ: Math.max(acc.maxZ, d.bounds.maxZ),
  }), { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity, minZ: Infinity, maxZ: -Infinity });
  base.originalBbox = b;

  if (!settings.geo) {
    if (!r.text) msgs.push("Coordinate system unknown — enter it, or align manually and check against control points.");
    else msgs.push("Coordinate system known but not applied — press Match coordinates.");
    if (!anchorPole(poles)) msgs.push("No pole has GPS coordinates.");
    base.status = settings.origin || settings.rotation_deg ? "WARNING" : "NEEDS INPUT";
    if (base.status === "WARNING") msgs.push("Manual alignment is a visual placement, not a verified transformation.");
    return base;
  }
  try {
    const hu = crsUnits(settings.geo.code);
    base.horizontalUnits = hu ? UNIT_LABEL[hu] : null;
    const corners = [[b.minX, b.minY], [b.maxX, b.minY], [b.minX, b.maxY], [b.maxX, b.maxY]].map(([X, Y]) => geoCloudToDesign(settings.geo!, X, Y));
    base.latLngBbox = { south: Math.min(...corners.map((c) => c.lat)), north: Math.max(...corners.map((c) => c.lat)), west: Math.min(...corners.map((c) => c.lng)), east: Math.max(...corners.map((c) => c.lng)) };
    base.designBbox = { minX: Math.min(...corners.map((c) => c.x)), maxX: Math.max(...corners.map((c) => c.x)), minZ: Math.min(...corners.map((c) => c.z)), maxZ: Math.max(...corners.map((c) => c.z)) };
    if (!corners.every((c) => Number.isFinite(c.lat) && Math.abs(c.lat) <= 90 && Math.abs(c.lng) <= 180)) throw new Error("Reprojected bounds are not valid coordinates — the coordinate system is probably wrong.");
    const d = base.designBbox, buf = 50;
    const inside = poles.filter((p) => p.gpsLat != null && p.layoutX_ft >= d.minX - buf && p.layoutX_ft <= d.maxX + buf && (p.layoutZ_ft ?? 0) >= d.minZ - buf && (p.layoutZ_ft ?? 0) <= d.maxZ + buf);
    const dt = settings.geo.datum;
    const csrs = /CSRS/i.test(r.text ?? "");
    base.uncertainty = (dt
      ? `Horizontal: pole GPS (WGS84 ≈ ITRF2014) shifted to NAD83(2011) with the NGS 14-parameter time-dependent transformation at epoch ${dt.epoch.toFixed(2)} (≈1–2 m shift, transformation accuracy a few cm; older NAD83 realizations such as HARN/NSRS2007 differ by a further few cm). `
      : csrs ? "Horizontal: NAD83(CSRS) is treated as equal to WGS84 — no CSRS shift is implemented (≈1–2 m). "
      : "Horizontal: depends on the dataset's own accuracy (see its metadata) and your pole GPS. ")
      + "Vertical: scene heights are relative to the cloud ground at the anchor pole; see Vertical datum for pole elevations.";
    if (dt) base.method += ` + NAD83(2011) datum shift (epoch ${dt.epoch.toFixed(2)})`;
    if (!inside.length) {
      base.status = "WARNING";
      msgs.push("The point cloud does not cover any GPS pole after reprojection. It has not been moved to fit — check the dataset or the pole GPS.");
    } else {
      base.status = r.from === "file" ? "ALIGNED" : "WARNING";
      msgs.push(`${inside.length} of ${poles.length} pole(s) fall inside the cloud's coverage.`);
      if (r.from === "user") msgs.push("Coordinate system was entered by hand, not read from the file.");
    }
    if (!base.verticalDatum) msgs.push("Vertical datum not declared.");
  } catch (e) {
    base.status = "FAILED"; msgs.push((e as Error).message);
  }
  return base;
}
