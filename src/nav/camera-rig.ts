import * as THREE from "three";
import {
  clamp,
  easeInOutCubic,
  extractBasis,
  quaternionFromViewDirection,
  WORLD_UP,
} from "@/nav/math";
import type { NavState } from "@/nav/nav-state";

export const VIEW_ANIMATION_MS = 300;
export const HOME_DIRECTION = Object.freeze(new THREE.Vector3(-1, -1, 1).normalize());

const LOCAL_X = new THREE.Vector3(1, 0, 0);
const MIN_DISTANCE = 2;
const MAX_DISTANCE = 2000;
const INVARIANT_EPS = 1e-6;

interface ViewAnimation {
  q0: THREE.Quaternion;
  q1: THREE.Quaternion;
  startMs: number;
  durationMs: number;
  startTarget: THREE.Vector3;
  startDistance: number;
}

export interface CameraRigOptions {
  orbitSpeed?: number;
  zoomFactor?: number;
  minDistance?: number;
  maxDistance?: number;
  now?: () => number;
}

/**
 * Custom Z-up ENU CameraRig (no OrbitControls).
 * The sole writer of NavState.q, NavState.target, and NavState.distance.
 */
export class CameraRig {
  readonly state: NavState;
  private readonly orbitSpeed: number;
  private readonly zoomFactor: number;
  private readonly minDistance: number;
  private readonly maxDistance: number;
  private readonly now: () => number;
  private anim: ViewAnimation | null = null;

  private readonly _qYaw = new THREE.Quaternion();
  private readonly _qPitch = new THREE.Quaternion();
  private readonly _qCandidate = new THREE.Quaternion();

  constructor(state: NavState, options: CameraRigOptions = {}) {
    this.state = state;
    this.orbitSpeed = options.orbitSpeed ?? 0.0065;
    this.zoomFactor = options.zoomFactor ?? 0.0012;
    this.minDistance = options.minDistance ?? MIN_DISTANCE;
    this.maxDistance = options.maxDistance ?? MAX_DISTANCE;
    this.now = options.now ?? (() => performance.now());
  }

  get isAnimating(): boolean {
    return this.anim !== null;
  }

  /** Any user input immediately cancels an in-flight view transition. */
  cancelAnimation(): boolean {
    if (!this.anim) return false;
    this.anim = null;
    return true;
  }

  /**
   * Orbit by pixel deltas (or raw radians via orbitRadians).
   * Yaw = premultiply by rotation about WORLD Z.
   * Pitch = postmultiply by rotation about CAMERA local X.
   * Rejects any pitch step that flips the camera over (up.z < 0).
   */
  orbit(deltaXpx: number, deltaYpx: number): void {
    this.orbitRadians(-deltaXpx * this.orbitSpeed, -deltaYpx * this.orbitSpeed);
  }

  orbitRadians(yawRad: number, pitchRad: number): void {
    this.cancelAnimation();

    if (yawRad !== 0) {
      this._qYaw.setFromAxisAngle(WORLD_UP, yawRad);
      this.state.q.premultiply(this._qYaw).normalize();
    }

    if (pitchRad !== 0) {
      this._qPitch.setFromAxisAngle(LOCAL_X, pitchRad);
      this._qCandidate.copy(this.state.q).multiply(this._qPitch).normalize();
      const { up } = extractBasis(this._qCandidate);
      if (up.z >= 0) {
        this.state.q.copy(this._qCandidate);
      }
    }
  }

  /** Pan target along camera right & up axes in world ENU space. */
  pan(deltaXpx: number, deltaYpx: number, viewportHeightPx: number, fovDeg: number): void {
    this.cancelAnimation();
    if (viewportHeightPx <= 0) return;
    const { right, up } = extractBasis(this.state.q);
    const worldHeight = 2 * this.state.distance * Math.tan((fovDeg * Math.PI) / 360);
    const scale = worldHeight / viewportHeightPx;
    this.state.target.addScaledVector(right, -deltaXpx * scale);
    this.state.target.addScaledVector(up, deltaYpx * scale);
  }

  /** Zoom changes distance only; camera position is recomputed every frame. */
  zoomByWheel(deltaY: number): void {
    this.cancelAnimation();
    const factor = Math.exp(deltaY * this.zoomFactor);
    this.state.distance = clamp(this.state.distance * factor, this.minDistance, this.maxDistance);
  }

  zoomByScale(scaleRatio: number): void {
    this.cancelAnimation();
    if (!(scaleRatio > 0) || !Number.isFinite(scaleRatio)) return;
    this.state.distance = clamp(this.state.distance / scaleRatio, this.minDistance, this.maxDistance);
  }

  /** Animate to a target unit quaternion over exactly 300 ms using easeInOutCubic. */
  animateToQuaternion(targetQ: THREE.Quaternion, durationMs = VIEW_ANIMATION_MS): void {
    const q0 = this.state.q.clone().normalize();
    const q1 = targetQ.clone().normalize();
    // Shortest arc slerp
    if (q0.dot(q1) < 0) q1.set(-q1.x, -q1.y, -q1.z, -q1.w);

    this.anim = {
      q0,
      q1,
      startMs: this.now(),
      durationMs,
      startTarget: this.state.target.clone(),
      startDistance: this.state.distance,
    };
  }

  /** Animate to a view direction vector d (pointing from target toward camera). */
  animateToDirection(direction: THREE.Vector3, durationMs = VIEW_ANIMATION_MS): void {
    const q1 = quaternionFromViewDirection(direction);
    this.animateToQuaternion(q1, durationMs);
  }

  /** Animate ±90° (or arbitrary angle) rotation around WORLD Z. */
  rotateAroundZ(angleRad: number, durationMs = VIEW_ANIMATION_MS): void {
    const baseQ = this.anim ? this.anim.q1.clone() : this.state.q.clone();
    const qRot = new THREE.Quaternion().setFromAxisAngle(WORLD_UP, angleRad);
    const q1 = qRot.multiply(baseQ).normalize();
    this.animateToQuaternion(q1, durationMs);
  }

  /** Reset orientation to Home (SW ISO) via 300 ms animation. */
  animateHome(durationMs = VIEW_ANIMATION_MS): void {
    this.animateToDirection(HOME_DIRECTION, durationMs);
  }

  /** Fit target and distance (for explicit Fit button, outside view-angle animation). */
  fitTo(target: THREE.Vector3, distance: number, direction?: THREE.Vector3): void {
    this.cancelAnimation();
    this.state.target.copy(target);
    this.state.distance = clamp(distance, this.minDistance, this.maxDistance);
    if (direction) {
      this.animateToDirection(direction);
    }
  }

  /** Advance active view animation from the single rAF loop. */
  update(nowMs = this.now()): void {
    if (!this.anim) return;
    const { q0, q1, startMs, durationMs, startTarget, startDistance } = this.anim;

    if (
      this.state.target.distanceTo(startTarget) > INVARIANT_EPS ||
      Math.abs(this.state.distance - startDistance) > INVARIANT_EPS
    ) {
      console.error(
        "[CameraRig] Invariant violation: target or distance changed during view animation.",
        { expectedTarget: startTarget, actualTarget: this.state.target, expectedDistance: startDistance, actualDistance: this.state.distance },
      );
    }

    const rawT = durationMs <= 0 ? 1 : (nowMs - startMs) / durationMs;
    const t = clamp(rawT, 0, 1);
    const eased = easeInOutCubic(t);

    this.state.q.copy(q0).slerp(q1, eased).normalize();

    if (t >= 1) {
      this.state.q.copy(q1).normalize();
      this.anim = null;
    }
  }
}