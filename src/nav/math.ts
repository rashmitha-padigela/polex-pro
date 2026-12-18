import * as THREE from "three";

export const RAD2DEG = 180 / Math.PI;
export const DEG2RAD = Math.PI / 180;

export const WORLD_EAST = Object.freeze(new THREE.Vector3(1, 0, 0));
export const WORLD_NORTH = Object.freeze(new THREE.Vector3(0, 1, 0));
export const WORLD_UP = Object.freeze(new THREE.Vector3(0, 0, 1));

const SINGULARITY_EPS = 0.99999;

export interface CameraBasis {
  right: THREE.Vector3;
  up: THREE.Vector3;
  back: THREE.Vector3;
  forward: THREE.Vector3;
}

export interface OrientationHPR {
  /** Clockwise from True North (+Y), normalized to [0, 360). */
  heading: number;
  /** Elevation angle in [-90, 90]; looking down is negative. */
  pitch: number;
  /** Bank angle in (-180, 180]; 0 at nadir/zenith singularities. */
  roll: number;
}

export function clamp(value: number, min: number, max: number): number {
  return value < min ? min : value > max ? max : value;
}

export function normalizeHeadingDeg(deg: number): number {
  const mod = ((deg % 360) + 360) % 360;
  return mod === 360 ? 0 : mod;
}

export function easeInOutCubic(t: number): number {
  const x = clamp(t, 0, 1);
  return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
}

/** Extract right (col0), up (col1), back (col2), forward (-col2) from q without THREE.Euler. */
export function extractBasis(q: THREE.Quaternion): CameraBasis {
  const m = new THREE.Matrix4().makeRotationFromQuaternion(q);
  const right = new THREE.Vector3();
  const up = new THREE.Vector3();
  const back = new THREE.Vector3();
  m.extractBasis(right, up, back);
  const forward = back.clone().negate();
  return { right, up, back, forward };
}

/** Build a normalized Quaternion from an orthonormal right-handed basis (right, up, back). */
export function quaternionFromBasis(
  right: THREE.Vector3,
  up: THREE.Vector3,
  back: THREE.Vector3,
  out = new THREE.Quaternion(),
): THREE.Quaternion {
  const m = new THREE.Matrix4().makeBasis(right, up, back);
  return out.setFromRotationMatrix(m).normalize();
}

/**
 * Exact ENU Z-up orientation math (no THREE.Euler).
 * +X = East, +Y = True North, +Z = Up. Camera local: right=+X, up=+Y, forward=-Z.
 */
export function orientationFromQuaternion(q: THREE.Quaternion): OrientationHPR {
  const { right, up, forward: f } = extractBasis(q);
  const pitch = Math.asin(clamp(f.z, -1, 1)) * RAD2DEG;

  if (Math.abs(f.z) > SINGULARITY_EPS) {
    const headingRad = f.z < 0 ? Math.atan2(up.x, up.y) : Math.atan2(-up.x, -up.y);
    return {
      heading: normalizeHeadingDeg(headingRad * RAD2DEG),
      pitch,
      roll: 0,
    };
  }

  const heading = normalizeHeadingDeg(Math.atan2(f.x, f.y) * RAD2DEG);
  const roll = Math.atan2(right.z, up.z) * RAD2DEG;
  return { heading, pitch, roll };
}

/**
 * Reconstruct a Quaternion from (heading, pitch, roll) in degrees without THREE.Euler.
 * Exact inverse of orientationFromQuaternion for all non-singular pitches (and exact at poles with roll=0).
 */
export function quaternionFromOrientation(
  headingDeg: number,
  pitchDeg: number,
  rollDeg = 0,
  out = new THREE.Quaternion(),
): THREE.Quaternion {
  const h = headingDeg * DEG2RAD;
  const p = clamp(pitchDeg, -90, 90) * DEG2RAD;
  const r = rollDeg * DEG2RAD;

  const sinH = Math.sin(h);
  const cosH = Math.cos(h);
  const sinP = Math.sin(p);
  const cosP = Math.cos(p);

  const forward = new THREE.Vector3(sinH * cosP, cosH * cosP, sinP);
  const back = forward.clone().negate();

  if (Math.abs(forward.z) > SINGULARITY_EPS) {
    // At TOP (forward.z ~ -1): up points toward heading; at BOTTOM (forward.z ~ +1): -up points toward heading
    const sign = forward.z < 0 ? 1 : -1;
    const up = new THREE.Vector3(sign * sinH, sign * cosH, 0).normalize();
    const right = new THREE.Vector3().crossVectors(up, back).normalize();
    up.crossVectors(back, right).normalize();
    return quaternionFromBasis(right, up, back, out);
  }

  const r0 = new THREE.Vector3(cosH, -sinH, 0);
  const u0 = new THREE.Vector3(-sinH * sinP, -cosH * sinP, cosP);

  const cosR = Math.cos(r);
  const sinR = Math.sin(r);
  const right = r0.clone().multiplyScalar(cosR).addScaledVector(u0, sinR).normalize();
  const up = u0.clone().multiplyScalar(cosR).addScaledVector(r0, -sinR).normalize();
  return quaternionFromBasis(right, up, back, out);
}

/**
 * Target orientation for a view direction d (from target toward camera).
 * back = normalize(d); right = normalize(upHint x back); up = back x right.
 * upHint = (0,0,1), except TOP and BOTTOM use (0,1,0).
 */
export function quaternionFromViewDirection(
  direction: THREE.Vector3,
  out = new THREE.Quaternion(),
): THREE.Quaternion {
  const back = direction.clone().normalize();
  if (back.lengthSq() < 1e-12) return out.identity();
  const isVertical = Math.abs(back.z) > SINGULARITY_EPS;
  const upHint = isVertical ? WORLD_NORTH : WORLD_UP;
  const right = new THREE.Vector3().crossVectors(upHint, back).normalize();
  const up = new THREE.Vector3().crossVectors(back, right).normalize();
  return quaternionFromBasis(right, up, back, out);
}

/**
 * Shortest angular separation in degrees between two unit quaternions.
 * Uses Kahan's numerically stable 2*atan2(||a - b'||, ||a + b'||) form
 * to avoid acos catastrophic precision loss near 0°.
 */
export function quaternionAngleDeg(a: THREE.Quaternion, b: THREE.Quaternion): number {
  const sign = a.dot(b) < 0 ? -1 : 1;
  const dx = a.x - sign * b.x;
  const dy = a.y - sign * b.y;
  const dz = a.z - sign * b.z;
  const dw = a.w - sign * b.w;
  const sx = a.x + sign * b.x;
  const sy = a.y + sign * b.y;
  const sz = a.z + sign * b.z;
  const sw = a.w + sign * b.w;
  const diffNorm = Math.hypot(dx, dy, dz, dw);
  const sumNorm = Math.hypot(sx, sy, sz, sw);
  return 2 * Math.atan2(diffNorm, sumNorm) * RAD2DEG;
}

/** SYNC ERROR = max angle (deg) between NavState.q, camera.quaternion, and cubeCamera.quaternion. */
export function computeSyncErrorDeg(
  navQ: THREE.Quaternion,
  cameraQ: THREE.Quaternion,
  cubeCameraQ: THREE.Quaternion,
): number {
  return Math.max(
    quaternionAngleDeg(navQ, cameraQ),
    quaternionAngleDeg(navQ, cubeCameraQ),
    quaternionAngleDeg(cameraQ, cubeCameraQ),
  );
}

/** Format an angle to 2 decimals without "-0.00" or "360.00" (when wrapped). */
export function formatDeg(value: number, wrap360 = false): string {
  let v = wrap360 ? normalizeHeadingDeg(value) : value;
  if (wrap360 && v >= 359.995) v = 0;
  if (Math.abs(v) < 0.005) v = 0;
  return v.toFixed(2);
}