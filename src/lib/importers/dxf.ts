/* eslint-disable @typescript-eslint/no-explicit-any */
import DxfParser from "dxf-parser";
import type { Feature, FeatureCollection, Geometry, Position } from "geojson";
import type { EngineeringFeatureProperties, ImportResult, ImportWarning, ProgressCallback } from "./types";
import { normalizeCrs, projectFeatureCollection, registerCrs, canProject } from "./crs";
import { computeBbox } from "./bbox";
import { summarizeLayers } from "./summary";

// AutoCAD Color Index → hex (first 16 std colors)
const ACI: Record<number, string> = {
  0: "#000000", 1: "#FF0000", 2: "#FFFF00", 3: "#00FF00", 4: "#00FFFF",
  5: "#0000FF", 6: "#FF00FF", 7: "#FFFFFF", 8: "#808080", 9: "#C0C0C0",
};
function aciColor(n?: number): string | undefined {
  if (n == null) return undefined;
  if (ACI[n]) return ACI[n];
  return "#909090";
}

export interface DxfOptions {
  sourceCrs?: string;
  proj4Def?: string;   // full +proj string if provided
  originLngLat?: [number, number]; // if no CRS, anchor the drawing here (meters)
  scaleToMeters?: number; // multiplier: 1 for meters, 0.3048 for feet, etc.
}

/** Files above this size skip the structural pre-pass to protect memory. */
const VALIDATE_MAX_BYTES = 80 * 1024 * 1024;

export async function parseDxf(
  file: File,
  text: string,
  onProgress?: ProgressCallback,
  opts: DxfOptions = {},
): Promise<ImportResult> {
  const warnings: ImportWarning[] = [];

  // ---- structural pre-flight: validate, repair what we safely can ----------
  if (file.size <= VALIDATE_MAX_BYTES) {
    onProgress?.({ stage: "parse", message: "Validating DXF structure" });
    const { validateDxfText, repairDxfText, formatDxfIssues } = await import("@/lib/exporters/dxf-validate");
    const report = validateDxfText(text);
    if (!report.ok) {
      const fixed = repairDxfText(text);
      for (const issue of fixed.issues.slice(0, 50)) {
        warnings.push({ code: `dxf_${issue.code}`, message: issue.message });
      }
      if (fixed.repairs > 0) {
        text = fixed.text;
        warnings.push({
          code: "dxf_repaired",
          message: `Repaired ${fixed.repairs} structural problem(s) in ${file.name} before import.`,
        });
      }
      if (!fixed.ok) {
        const remaining = fixed.issues.filter((i) => i.severity === "error");
        if (remaining.length) {
          throw new Error(
            `${file.name} is not a valid DXF and could not be repaired automatically:\n${formatDxfIssues(remaining)}`,
          );
        }
      }
    }
  } else {
    warnings.push({
      code: "dxf_validation_skipped",
      message: `${file.name} is larger than 80 MB — structural validation was skipped to conserve memory.`,
    });
  }

  onProgress?.({ stage: "parse", message: "Parsing DXF" });
  const parser = new DxfParser();
  let dxf: any;
  try {
    dxf = parser.parseSync(text) as any;
  } catch (err) {
    throw new Error(`DXF parse failed: ${(err as Error).message}`);
  }
  if (!dxf) throw new Error("DXF parser returned no data");


  const features: Feature<Geometry, EngineeringFeatureProperties>[] = [];

  const blocks: Record<string, any> = dxf.blocks ?? {};
  const layers: Record<string, any> = dxf.tables?.layer?.layers ?? {};
  const entities: any[] = dxf.entities ?? [];

  for (const e of entities) {
    try {
      convertEntity(e, blocks, layers, features, warnings);
    } catch (err) {
      warnings.push({
        code: "dxf_entity_failed",
        message: `Failed to convert ${e?.type ?? "entity"}: ${(err as Error).message}`,
        layer: e?.layer,
      });
    }
  }

  const fc: FeatureCollection<Geometry, EngineeringFeatureProperties> = {
    type: "FeatureCollection",
    features,
  };

  // If the caller supplied a CRS, register and reproject.  Otherwise the DXF
  // stays in its native drawing units (useful for pure engineering export).
  let sourceCrs = "";
  if (opts.sourceCrs) {
    sourceCrs = normalizeCrs(opts.sourceCrs);
    if (opts.proj4Def) registerCrs(sourceCrs, opts.proj4Def);
    if (!canProject(sourceCrs)) {
      warnings.push({ code: "dxf_unknown_crs", message: `CRS ${sourceCrs} not registered; leaving coords untouched.` });
      sourceCrs = "";
    }
  } else if (opts.originLngLat) {
    // Anchor drawing origin at lat/lng, treat XY as meters × scale.
    anchorAtLngLat(fc, opts.originLngLat, opts.scaleToMeters ?? 1);
    sourceCrs = "EPSG:4326";
    warnings.push({
      code: "dxf_anchored",
      message: `No CRS supplied; drawing anchored at ${opts.originLngLat[1]}, ${opts.originLngLat[0]}.`,
    });
  } else {
    warnings.push({
      code: "dxf_no_crs",
      message: "DXF has no CRS. Geometry is in raw drawing units; supply a source CRS or origin to place it on the map.",
    });
  }

  if (!sourceCrs) {
    throw new Error("DXF has no embedded geographic CRS. Select the drawing source CRS (or an origin and drawing units) before import.");
  }
  const projected = projectFeatureCollection(fc, sourceCrs);

  return {
    format: "dxf",
    filename: file.name,
    sizeBytes: file.size,
    sourceCrs,
    bbox: computeBbox(projected),
    layers: summarizeLayers(projected),
    warnings,
    metadata: {
      layers: Object.keys(layers),
      blocks: Object.keys(blocks),
      header: dxf.header ? Object.keys(dxf.header).length : 0,
    },
    featureCollection: projected,
  };
}

function anchorAtLngLat(
  fc: FeatureCollection<Geometry, EngineeringFeatureProperties>,
  origin: [number, number],
  scale: number,
) {
  const [lng0, lat0] = origin;
  const metersPerDegLat = 111320;
  const metersPerDegLng = 111320 * Math.cos((lat0 * Math.PI) / 180);
  const project = (p: Position): Position => {
    const [x, y, z] = p;
    const dxm = x * scale, dym = y * scale;
    const lng = lng0 + dxm / metersPerDegLng;
    const lat = lat0 + dym / metersPerDegLat;
    return z != null ? [lng, lat, z * scale] : [lng, lat];
  };
  const walk = (c: unknown): unknown => {
    if (!Array.isArray(c)) return c;
    if (typeof c[0] === "number") return project(c as Position);
    return (c as unknown[]).map(walk);
  };
  for (const f of fc.features) {
    if (!f.geometry) continue;
    if (f.geometry.type === "GeometryCollection") {
      for (const g of f.geometry.geometries) {
        (g as any).coordinates = walk((g as any).coordinates);
      }
    } else {
      (f.geometry as any).coordinates = walk((f.geometry as any).coordinates);
    }
  }
}

function convertEntity(
  e: any,
  blocks: Record<string, any>,
  layers: Record<string, any>,
  out: Feature<Geometry, EngineeringFeatureProperties>[],
  warnings: ImportWarning[],
  xform?: (p: Position) => Position,
) {
  const layerName = e.layer ?? "0";
  const layerDef = layers[layerName];
  const color = aciColor(e.color ?? layerDef?.color);
  const baseProps = (geom: Geometry, entityType: string, extra: Record<string, unknown> = {}): EngineeringFeatureProperties => ({
    layer: layerName,
    style: color ? { stroke: color, strokeWeight: e.lineweight ? e.lineweight / 10 : 2 } : undefined,
    entityType,
    sourceId: e.handle,
    attributes: {
      handle: e.handle,
      color: e.color,
      lineType: e.lineType,
      thickness: e.thickness,
      elevation: e.elevation,
      extrusion: e.extrusionDirection,
      ...extra,
    },
  });
  const T = (p: any): Position => {
    const pos: Position = [num(p.x), num(p.y), num(p.z)];
    return xform ? xform(pos) : pos;
  };

  switch (e.type) {
    case "POINT":
      out.push(f({ type: "Point", coordinates: T(e.position ?? e) }, baseProps({ type: "Point", coordinates: [] } as any, "POINT")));
      return;
    case "LINE":
      out.push(f(
        { type: "LineString", coordinates: [T(e.vertices?.[0] ?? e.start), T(e.vertices?.[1] ?? e.end)] },
        baseProps({ type: "LineString", coordinates: [] } as any, "LINE"),
      ));
      return;
    case "LWPOLYLINE":
    case "POLYLINE": {
      const verts = (e.vertices ?? []).map(T);
      if (verts.length < 2) return;
      const closed = !!(e.shape || e.closed);
      if (closed && verts.length >= 3) {
        const ring = [...verts];
        if (!posEq(ring[0], ring[ring.length - 1])) ring.push(ring[0]);
        out.push(f({ type: "Polygon", coordinates: [ring] }, baseProps({ type: "Polygon", coordinates: [] } as any, e.type)));
      } else {
        out.push(f({ type: "LineString", coordinates: verts }, baseProps({ type: "LineString", coordinates: [] } as any, e.type)));
      }
      return;
    }
    case "CIRCLE": {
      const ring = arcRing(e.center, e.radius, 0, 360, 64);
      const coords = ring.map(T);
      out.push(f({ type: "Polygon", coordinates: [coords] }, baseProps({ type: "Polygon", coordinates: [] } as any, "CIRCLE", { radius: e.radius })));
      return;
    }
    case "ARC": {
      const pts = arcRing(e.center, e.radius, e.startAngle, e.endAngle, 48);
      out.push(f({ type: "LineString", coordinates: pts.map(T) }, baseProps({ type: "LineString", coordinates: [] } as any, "ARC", { radius: e.radius, startAngle: e.startAngle, endAngle: e.endAngle })));
      return;
    }
    case "ELLIPSE": {
      const pts = ellipseRing(e.center, e.majorAxisEndPoint, e.axisRatio, e.startAngle ?? 0, e.endAngle ?? Math.PI * 2, 64);
      const closed = Math.abs((e.endAngle ?? Math.PI * 2) - (e.startAngle ?? 0)) >= Math.PI * 2 - 1e-6;
      const coords = pts.map(T);
      out.push(closed
        ? f({ type: "Polygon", coordinates: [coords] }, baseProps({ type: "Polygon", coordinates: [] } as any, "ELLIPSE"))
        : f({ type: "LineString", coordinates: coords }, baseProps({ type: "LineString", coordinates: [] } as any, "ELLIPSE")));
      return;
    }
    case "SPLINE": {
      const pts: Position[] = (e.controlPoints ?? e.fitPoints ?? []).map((p: any) => T(p));
      if (pts.length >= 2) {
        out.push(f({ type: "LineString", coordinates: pts }, baseProps({ type: "LineString", coordinates: [] } as any, "SPLINE", {
          degree: e.degreeOfSplineCurve, knots: e.knotValues?.length,
        })));
      }
      return;
    }
    case "TEXT":
    case "MTEXT": {
      const pos = T(e.startPoint ?? e.position ?? e);
      out.push(f({ type: "Point", coordinates: pos }, {
        ...baseProps({ type: "Point", coordinates: [] } as any, e.type),
        labels: { text: e.text ?? e.string ?? "" },
        attributes: { ...baseProps({} as any, e.type).attributes, text: e.text ?? e.string, height: e.textHeight, rotation: e.rotation, style: e.textStyle },
      }));
      return;
    }
    case "INSERT": {
      const blk = blocks[e.name];
      if (!blk?.entities) {
        warnings.push({ code: "dxf_missing_block", message: `INSERT references unknown block '${e.name}'`, layer: layerName });
        return;
      }
      const { x = 0, y = 0, z = 0 } = e.position ?? {};
      const sx = e.xScale ?? 1, sy = e.yScale ?? 1, sz = e.zScale ?? 1;
      const rot = ((e.rotation ?? 0) * Math.PI) / 180;
      const cos = Math.cos(rot), sin = Math.sin(rot);
      const insertXform = (p: Position): Position => {
        const [px, py, pz] = p;
        const rx = px * sx, ry = py * sy;
        const nx = rx * cos - ry * sin + x;
        const ny = rx * sin + ry * cos + y;
        const nz = (pz ?? 0) * sz + z;
        return xform ? xform([nx, ny, nz]) : [nx, ny, nz];
      };
      for (const child of blk.entities) convertEntity(child, blocks, layers, out, warnings, insertXform);
      return;
    }
    case "HATCH": {
      const boundaries = e.boundaries ?? [];
      const rings: Position[][] = [];
      for (const b of boundaries) {
        const pts: Position[] = (b?.edges ?? [])
          .flatMap((edge: any) => edge?.vertices ? edge.vertices.map(T) : [])
          .filter(Boolean);
        if (pts.length >= 3) {
          if (!posEq(pts[0], pts[pts.length - 1])) pts.push(pts[0]);
          rings.push(pts);
        }
      }
      if (rings.length) {
        out.push(f({ type: "Polygon", coordinates: rings }, baseProps({ type: "Polygon", coordinates: [] } as any, "HATCH")));
      }
      return;
    }
    case "DIMENSION":
    case "LEADER":
      // Rendered as their definition points so the marker survives round-trips.
      if (Array.isArray(e.vertices) && e.vertices.length) {
        out.push(f({ type: "LineString", coordinates: e.vertices.map(T) }, baseProps({ type: "LineString", coordinates: [] } as any, e.type)));
      }
      return;
    default:
      warnings.push({ code: "dxf_unsupported_entity", message: `Skipping DXF entity ${e.type}`, layer: layerName });
  }
}

function f(g: Geometry, p: EngineeringFeatureProperties): Feature<Geometry, EngineeringFeatureProperties> {
  return { type: "Feature", geometry: g, properties: p };
}
function num(v: any): number { return typeof v === "number" && isFinite(v) ? v : 0; }
function posEq(a: Position, b: Position) { return a[0] === b[0] && a[1] === b[1]; }

function arcRing(center: any, r: number, startDeg: number, endDeg: number, segs: number): Position[] {
  const cx = num(center?.x), cy = num(center?.y), cz = num(center?.z);
  const a0 = (startDeg * Math.PI) / 180, a1 = (endDeg * Math.PI) / 180;
  const span = a1 <= a0 ? a1 + Math.PI * 2 - a0 : a1 - a0;
  const out: Position[] = [];
  for (let i = 0; i <= segs; i++) {
    const t = a0 + (span * i) / segs;
    out.push([cx + r * Math.cos(t), cy + r * Math.sin(t), cz]);
  }
  return out;
}

function ellipseRing(center: any, majorEnd: any, ratio: number, aStart: number, aEnd: number, segs: number): Position[] {
  const cx = num(center?.x), cy = num(center?.y), cz = num(center?.z);
  const mx = num(majorEnd?.x), my = num(majorEnd?.y);
  const majLen = Math.hypot(mx, my);
  const rot = Math.atan2(my, mx);
  const minLen = majLen * (ratio || 1);
  const span = aEnd - aStart;
  const out: Position[] = [];
  for (let i = 0; i <= segs; i++) {
    const t = aStart + (span * i) / segs;
    const lx = majLen * Math.cos(t), ly = minLen * Math.sin(t);
    const x = cx + lx * Math.cos(rot) - ly * Math.sin(rot);
    const y = cy + lx * Math.sin(rot) + ly * Math.cos(rot);
    out.push([x, y, cz]);
  }
  return out;
}
