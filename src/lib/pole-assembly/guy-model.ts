import * as THREE from 'three';
import type { Attachment, PoleState } from '@/components/pole-designer/types';
import { guyDimensions, guyGeometry } from './guy-anchor';
import { poleSurfaceRadius, rotatePoleOffset } from './pole-frame';

/** One true-scale local model for every 3D surface; unknown diameters remain schematic lines. */
export function buildGuyModel(a: Attachment, pole: PoleState, above: number, material: THREE.Material) {
  const group = new THREE.Group();
  const h = above - a.heightFromTop, g = guyGeometry(pole, a, h), d = guyDimensions(a.props);
  if (!g.lead || g.ux === null || g.uz === null) return group;
  const startWorld = { x: g.ux * poleSurfaceRadius(pole, h), y: h, z: g.uz * poleSurfaceRadius(pole, h) };
  const endWorld = { x: g.ux * g.lead, y: g.anchorY, z: g.uz * g.lead };
  const inverse = { headingDeg: -(pole.headingDeg ?? 0) };
  const s = rotatePoleOffset(startWorld, inverse), e = rotatePoleOffset(endWorld, inverse);
  const start = new THREE.Vector3(s.x, s.y, s.z), end = new THREE.Vector3(e.x, e.y, e.z);
  const unit = end.clone().sub(start).normalize();
  const cylinder = (name: string, from: THREE.Vector3, to: THREE.Vector3, radius: number) => {
    const length = from.distanceTo(to); if (!(length > 0)) return;
    const mesh = new THREE.Mesh(new THREE.CylinderGeometry(radius, radius, length, 10), material);
    mesh.name = name; mesh.position.copy(from).add(to).multiplyScalar(0.5);
    mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), to.clone().sub(from).normalize());
    group.add(mesh);
  };
  if (d.wireDiameter_in !== null) cylinder('guy-wire', start, end, d.wireDiameter_in / 24);
  else {
    const line = new THREE.Line(new THREE.BufferGeometry().setFromPoints([start, end]), new THREE.LineBasicMaterial({ color: material instanceof THREE.MeshStandardMaterial ? material.color : undefined }));
    line.name = 'guy-wire-unresolved'; group.add(line);
  }
  if (a.props.hasAnchor !== 0 && d.rodDiameter_in !== null && d.rodLength_ft !== null) {
    const bottom = end.clone().addScaledVector(unit, d.rodLength_ft);
    cylinder('anchor-rod', end, bottom, d.rodDiameter_in / 24);
    // The eye is schematic connection hardware, not a rated manufacturer envelope.
    const eye = new THREE.Mesh(new THREE.TorusGeometry(d.rodDiameter_in / 12, d.rodDiameter_in / 48, 8, 20), material);
    eye.name = 'anchor-eye-schematic'; eye.position.copy(end); group.add(eye);
    const plate = new THREE.Mesh(new THREE.CylinderGeometry(0.35, 0.35, 0.04, 20), material);
    plate.name = 'anchor-symbol-schematic'; plate.position.copy(bottom); group.add(plate);
  }
  group.userData.dimensions = d;
  group.userData.start = start.toArray(); group.userData.end = end.toArray();
  return group;
}
export function disposeGuyModel(group: THREE.Group) {
  const materials = new Set<THREE.Material>();
  group.traverse(o => { if (o instanceof THREE.Mesh || o instanceof THREE.Line) { o.geometry.dispose(); for (const m of Array.isArray(o.material) ? o.material : [o.material]) materials.add(m); } });
  for (const m of materials) m.dispose();
}