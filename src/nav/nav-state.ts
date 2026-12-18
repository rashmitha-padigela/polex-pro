import * as THREE from "three";
import { quaternionFromViewDirection } from "@/nav/math";

const LOCAL_BACK = new THREE.Vector3(0, 0, 1);
const _back = new THREE.Vector3();

/**
 * Single source of truth for the 3D viewer navigation state.
 * Plain TypeScript object — never stored in React state.
 * Only CameraRig writes to this state; camera, ViewCube, compass and debug HUD read it.
 */
export class NavState {
  readonly q: THREE.Quaternion;
  readonly target: THREE.Vector3;
  distance: number;

  constructor(
    initialDirection = new THREE.Vector3(-1, -1, 1),
    target = new THREE.Vector3(0, 0, 6),
    distance = 68,
  ) {
    this.q = quaternionFromViewDirection(initialDirection);
    this.target = target.clone();
    this.distance = distance;
  }
}

/**
 * Recomputes camera.quaternion and camera.position purely from (q, target, distance).
 * Position is never integrated, eliminating floating-point drift.
 */
export function applyNavStateToCamera(state: NavState, camera: THREE.Camera): void {
  state.q.normalize();
  camera.up.set(0, 0, 1);
  camera.quaternion.copy(state.q);
  _back.copy(LOCAL_BACK).applyQuaternion(state.q);
  camera.position.copy(state.target).addScaledVector(_back, state.distance);
  camera.updateMatrixWorld(true);
}