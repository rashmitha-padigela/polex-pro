import { Matrix4, Quaternion, Vector3 } from "three";

/** Existing GIS/CAD frame: +X East, +Y Up, -Z North. No design data is transformed. */
export const CAD_NORTH = new Vector3(0, 0, -1);
export const CAD_UP = new Vector3(0, 1, 0);
export const CUBE_FACES = ["RIGHT", "LEFT", "TOP", "BOTTOM", "FRONT", "BACK"];
export const wrapDegrees = (degrees: number) => ((degrees % 360) + 360) % 360;

export function azimuthVector(degrees: number): Vector3 {
  const a = degrees * Math.PI / 180;
  return new Vector3(Math.sin(a), 0, -Math.cos(a));
}

export function vectorAzimuth(vector: Vector3): number | null {
  if (![vector.x, vector.y, vector.z].every(Number.isFinite) || Math.hypot(vector.x, vector.z) < 1e-8) return null;
  return wrapDegrees(Math.atan2(vector.x, -vector.z) * 180 / Math.PI);
}

/** Look bearing, not the opposite camera-position bearing; vertical views use screen up. */
export function cameraAzimuth(quaternion: Quaternion): number {
  return vectorAzimuth(CAD_NORTH.clone().applyQuaternion(quaternion))
    ?? vectorAzimuth(CAD_UP.clone().applyQuaternion(quaternion)) ?? 0;
}

/** Stable camera basis at both poles: top/bottom keep North at the top of the screen. */
export function viewQuaternion(outward: Vector3): Quaternion {
  const z = outward.clone().normalize();
  const up = Math.abs(z.dot(CAD_UP)) > 1 - 1e-8 ? CAD_NORTH : CAD_UP;
  const x = new Vector3().crossVectors(up, z).normalize();
  const y = new Vector3().crossVectors(z, x).normalize();
  return new Quaternion().setFromRotationMatrix(new Matrix4().makeBasis(x, y, z));
}

/** Spherical camera path keeps orbit radius even across opposite views; never crosses the target. */
export function interpolateView(q0: Quaternion, q1: Quaternion, radius0: number, radius1: number, progress: number) {
  const q = q0.clone().slerp(q1, progress);
  const radius = radius0 + (radius1 - radius0) * progress;
  return { quaternion: q, offset: new Vector3(0, 0, radius).applyQuaternion(q) };
}

/** Stored pole heading stays 0=East, positive toward South, matching the existing assembly frame. */
export const poleHeadingToAzimuth = (heading: number) => wrapDegrees(heading + 90);
export const azimuthToPoleHeading = (azimuth: number) => wrapDegrees(azimuth - 90);

export function cubeDirection(position: Vector3, faceNormal?: Vector3): Vector3 | null {
  const v = position.lengthSq() > 1e-8 ? position.clone() : faceNormal?.clone();
  if (!v || ![v.x, v.y, v.z].every(Number.isFinite) || v.lengthSq() < 1e-8) return null;
  return v.normalize();
}

/** Compass commands preserve elevation except at vertical singularities, where a slight tilt reveals bearing. */
export function bearingOutward(offset: Vector3, degrees: number): Vector3 {
  const radius = Math.max(offset.length(), 1e-8);
  const y = Math.min(0.98, Math.max(-0.98, offset.y / radius));
  const dir = azimuthVector(degrees).multiplyScalar(-Math.sqrt(1 - y * y));
  dir.y = y;
  return dir.normalize();
}