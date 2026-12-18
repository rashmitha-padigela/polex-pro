// Camera framing box for one design pole: base at its display ground, top at
// base + above-ground height, ±4 ft around the shaft.
import * as THREE from "three";
import { aboveGroundHeight, type PoleState } from "@/components/pole-designer/types";

export function expandPoleBox(p: PoleState, baseY: number, box: THREE.Box3) {
  const x = p.layoutX_ft, z = p.layoutZ_ft ?? 0;
  if (![x, z, baseY].every(Number.isFinite)) return box;
  box.expandByPoint(new THREE.Vector3(x - 4, baseY, z - 4));
  box.expandByPoint(new THREE.Vector3(x + 4, baseY + aboveGroundHeight(p), z + 4));
  return box;
}
