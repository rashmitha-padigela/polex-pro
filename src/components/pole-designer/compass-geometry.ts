import { azimuthVector, poleHeadingToAzimuth, azimuthToPoleHeading } from "@/lib/design-orientation";

/** GIS azimuth: North=-Z, East=+X. Stored engineering headings are unchanged. */
export function azimuthPoint(degrees: number, radius: number): [number, number, number] {
  return azimuthVector(degrees).multiplyScalar(radius).toArray();
}
export function headingToAzimuth(heading: number): number {
  return poleHeadingToAzimuth(heading);
}
export function azimuthToHeading(azimuth: number): number {
  return azimuthToPoleHeading(azimuth);
}
export function pointerHeading(x: number, z: number): number | null {
  if (!Number.isFinite(x) || !Number.isFinite(z) || Math.hypot(x, z) < 0.1) return null;
  const azimuth = Math.atan2(x, -z) * 180 / Math.PI;
  return azimuthToHeading(Math.round(azimuth / 5) * 5);
}