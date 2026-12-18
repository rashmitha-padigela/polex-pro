import { rotatePoleOffset } from "@/lib/pole-assembly/pole-frame";
// Georeferenced 3D network geometry — the exact same pole, cross-arm, insulator,
// equipment and sagged-conductor geometry the KMZ exporter writes, as plain
// lat/lng/alt vertices. Used by the KMZ writer and the Street View overlay so
// what is drawn over the panorama matches the exported KMZ vertex for vertex.

import type { PoleState, Span, Attachment } from "@/components/pole-designer/types";
import { computePoleGeometry } from "@/lib/coordinates";
import { buildExportPoleGeometry, resolveEndpointLocal } from "./scene-geometry";

export const FT_TO_M = 0.3048;

/** Metres per degree of latitude/longitude at a given latitude (WGS84 series). */
export function metresPerDegree(lat: number): { perLat: number; perLng: number } {
  const phi = (lat * Math.PI) / 180;
  return {
    perLat: 111132.92 - 559.82 * Math.cos(2 * phi) + 1.175 * Math.cos(4 * phi) - 0.0023 * Math.cos(6 * phi),
    perLng: 111412.84 * Math.cos(phi) - 93.5 * Math.cos(3 * phi) + 0.118 * Math.cos(5 * phi),
  };
}

/** Convert a local ENU offset (ft) into a WGS84 lat/lng from an anchor. */
export function offsetLatLng(lat: number, lng: number, east_ft: number, north_ft: number): [number, number] {
  const { perLat, perLng } = metresPerDegree(lat);
  return [lat + (north_ft * FT_TO_M) / perLat, lng + (east_ft * FT_TO_M) / perLng];
}

export interface GeoPoint { lat: number; lng: number; alt_m: number }

/** Local scene vector (ft) → WGS84 lon/lat/alt, using the app geometry as-is. */
export function localToGeo(
  anchor: [number, number], groundElev_ft: number | null, v: { x: number; y: number; z: number },
): GeoPoint {
  // Scene frame: +X east, +Z south, +Y up (ft above the pole ground contact).
  const [lat, lng] = offsetLatLng(anchor[0], anchor[1], v.x, -v.z);
  const alt_ft = groundElev_ft != null ? groundElev_ft + v.y : v.y;
  return { lat, lng, alt_m: alt_ft * FT_TO_M };
}

/** Sagged conductor between two attachment points (parabolic form, matching the
 *  designer's conductor curve). `steps` segments → steps+1 vertices. */
export function saggedPolyline(start: GeoPoint, end: GeoPoint, sag_ft: number, steps = 24): GeoPoint[] {
  const sag_m = sag_ft * FT_TO_M;
  const out: GeoPoint[] = [];
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    out.push({
      lng: start.lng + (end.lng - start.lng) * t,
      lat: start.lat + (end.lat - start.lat) * t,
      alt_m: start.alt_m + (end.alt_m - start.alt_m) * t - 4 * sag_m * t * (1 - t),
    });
  }
  return out;
}

export function poleLatLng(p: PoleState): [number, number] | null {
  if (p.gpsLat != null && p.gpsLng != null
    && Number.isFinite(p.gpsLat) && Number.isFinite(p.gpsLng)
    && Math.abs(p.gpsLat) <= 90 && Math.abs(p.gpsLng) <= 180) {
    return [p.gpsLat, p.gpsLng];
  }
  return null;
}

export type NetworkFeature =
  | { kind: "pole"; poleId: string; label: string; material: PoleState["type"]; base: GeoPoint; top: GeoPoint; groundAlt_m: number }
  | { kind: "crossarm"; poleId: string; id: string; material: string; face: GeoPoint[]; endA: GeoPoint; endB: GeoPoint; mount: [GeoPoint, GeoPoint] }
  | { kind: "insulator"; poleId: string; id: string; phase: string; mount: GeoPoint; tie: GeoPoint; terminal: GeoPoint }
  | { kind: "equipment"; poleId: string; id: string; equip: Attachment["kind"]; name: string; at: GeoPoint }
  | { kind: "conductor"; id: string; conductorType: Span["conductorType"]; phase?: string; points: GeoPoint[] };

export interface NetworkGeoOptions {
  /** Ground elevation (ft) to place each pole on. Defaults to the pole's own
   *  ground elevation (absolute), exactly as written to the KMZ. */
  groundFt?: (p: PoleState) => number | null;
}

/** Same geometry and vertices as the KMZ export (buildKmlWithReport). */
export function buildNetworkGeo(poles: PoleState[], spans: Span[], opts: NetworkGeoOptions = {}): NetworkFeature[] {
  const out: NetworkFeature[] = [];
  const groundOf = opts.groundFt ?? ((p: PoleState) => computePoleGeometry(p).ground.elevation_ft);
  const geo = new Map<string, { anchor: [number, number]; ground_ft: number | null }>();
  const scenes = new Map<string, ReturnType<typeof buildExportPoleGeometry>>();

  for (const p of poles) {
    const ll = poleLatLng(p);
    if (!ll) continue;
    const scene = buildExportPoleGeometry(p, poles, spans);
    scenes.set(p.id, scene);
    const ground_ft = groundOf(p);
    geo.set(p.id, { anchor: ll, ground_ft });
    const g0 = ground_ft != null ? ground_ft * FT_TO_M : 0;
    out.push({
      kind: "pole", poleId: p.id, label: p.label, material: p.type, groundAlt_m: g0,
      base: { lat: ll[0], lng: ll[1], alt_m: g0 },
      top: { lat: ll[0], lng: ll[1], alt_m: g0 + scene.above_ft * FT_TO_M },
    });
    for (const arm of scene.crossarms) {
      const c = localToGeo(ll, ground_ft, arm.frame.center);
      out.push({
        kind: "crossarm", poleId: p.id, id: arm.attachment.id,
        material: String(arm.attachment.props.material ?? ""),
        face: arm.topFace.map((v) => localToGeo(ll, ground_ft, v)),
        endA: localToGeo(ll, ground_ft, arm.endA), endB: localToGeo(ll, ground_ft, arm.endB),
        mount: [{ lat: ll[0], lng: ll[1], alt_m: c.alt_m }, c],
      });
    }
    for (const ins of scene.insulators) {
      out.push({
        kind: "insulator", poleId: p.id, id: ins.attachment.id, phase: ins.phase,
        mount: localToGeo(ll, ground_ft, ins.mount.mountPoint),
        tie: localToGeo(ll, ground_ft, ins.mount.tiePoint),
        terminal: localToGeo(ll, ground_ft, ins.mount.terminalPoint),
      });
    }
    for (const eq of scene.equipment) {
      out.push({
        kind: "equipment", poleId: p.id, id: eq.attachment.id, equip: eq.attachment.kind,
        name: eq.attachment.name, at: localToGeo(ll, ground_ft, eq.position),
      });
    }
  }

  const byId = new Map(poles.map((p) => [p.id, p] as const));
  for (const s of spans) {
    const A = byId.get(s.fromPoleId), B = byId.get(s.toPoleId);
    const gA = A && geo.get(A.id), gB = B && geo.get(B.id);
    const sA = A && scenes.get(A.id), sB = B && scenes.get(B.id);
    if (!A || !B || !gA || !gB || !sA || !sB) continue;
    const la = resolveEndpointLocal(s.fromRef, sA.attachments, sA.above_ft, A.type, A);
    const lb = resolveEndpointLocal(s.toRef, sB.attachments, sB.above_ft, B.type, B);
    if (!la || !lb) continue;
    out.push({
      kind: "conductor", id: s.id, conductorType: s.conductorType, phase: s.phase,
      points: saggedPolyline(localToGeo(gA.anchor, gA.ground_ft, rotatePoleOffset(la, A)), localToGeo(gB.anchor, gB.ground_ft, rotatePoleOffset(lb, B)), s.sag_ft),
    });
  }
  return out;
}
