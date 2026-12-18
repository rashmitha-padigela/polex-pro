import { describe, expect, it, vi } from "vitest";
import * as THREE from "three";
import {
  computeSyncErrorDeg,
  easeInOutCubic,
  extractBasis,
  orientationFromQuaternion,
  quaternionAngleDeg,
  quaternionFromBasis,
  quaternionFromOrientation,
  quaternionFromViewDirection,
} from "@/nav/math";
import { applyNavStateToCamera, NavState } from "@/nav/nav-state";
import { CameraRig, VIEW_ANIMATION_MS } from "@/nav/camera-rig";
import { VIEW_CUBE_ZONES, getViewCubeZone } from "@/nav/view-cube-zones";
import { ViewCube } from "@/nav/view-cube";

/** Deterministic PRNG (Mulberry32) for reproducible random-quaternion roundtrip tests. */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

describe("src/nav/math.ts — Exact Z-up ENU orientation math", () => {
  it("treats the identity quaternion as TOP view with North up (h=0, p=-90, r=0)", () => {
    const id = new THREE.Quaternion();
    const hpr = orientationFromQuaternion(id);
    expect(hpr.heading).toBeCloseTo(0, 6);
    expect(hpr.pitch).toBeCloseTo(-90, 6);
    expect(hpr.roll).toBeCloseTo(0, 6);

    const topQ = quaternionFromViewDirection(new THREE.Vector3(0, 0, 1));
    expect(quaternionAngleDeg(id, topQ)).toBeLessThan(1e-6);
  });

  it("matches all 8 standard acceptance views within ±0.01°", () => {
    const cases: Array<{
      id: string;
      expectedHeading?: number;
      expectedPitch: number;
      expectedRoll: number;
    }> = [
      { id: "FRONT", expectedHeading: 0, expectedPitch: 0, expectedRoll: 0 },
      { id: "RIGHT", expectedHeading: 270, expectedPitch: 0, expectedRoll: 0 },
      { id: "BACK", expectedHeading: 180, expectedPitch: 0, expectedRoll: 0 },
      { id: "LEFT", expectedHeading: 90, expectedPitch: 0, expectedRoll: 0 },
      { id: "TOP", expectedPitch: -90, expectedRoll: 0 },
      { id: "BOTTOM", expectedPitch: 90, expectedRoll: 0 },
      { id: "SW-ISO", expectedHeading: 45, expectedPitch: -35.26, expectedRoll: 0 },
      { id: "NE-ISO", expectedHeading: 225, expectedPitch: -35.26, expectedRoll: 0 },
    ];

    for (const c of cases) {
      const zone = getViewCubeZone(c.id);
      expect(zone).toBeDefined();
      const q = quaternionFromViewDirection(zone!.direction);
      const hpr = orientationFromQuaternion(q);

      if (c.expectedHeading !== undefined) {
        expect(Math.abs(hpr.heading - c.expectedHeading)).toBeLessThanOrEqual(0.01);
      }
      expect(Math.abs(hpr.pitch - c.expectedPitch)).toBeLessThanOrEqual(0.01);
      expect(Math.abs(hpr.roll - c.expectedRoll)).toBeLessThanOrEqual(0.01);
    }
  });

  it("passes random-quaternion roundtrip (basis and HPR) to 1e-6", () => {
    const rand = mulberry32(20261203);
    for (let i = 0; i < 100; i++) {
      // Uniform random unit quaternion (Shoemake)
      const u1 = rand();
      const u2 = rand() * Math.PI * 2;
      const u3 = rand() * Math.PI * 2;
      const s1 = Math.sqrt(1 - u1);
      const s2 = Math.sqrt(u1);
      const q = new THREE.Quaternion(
        s1 * Math.sin(u2),
        s1 * Math.cos(u2),
        s2 * Math.sin(u3),
        s2 * Math.cos(u3),
      ).normalize();

      // 1. Basis round-trip
      const basis = extractBasis(q);
      const qFromBasis = quaternionFromBasis(basis.right, basis.up, basis.back);
      expect(quaternionAngleDeg(q, qFromBasis)).toBeLessThan(1e-6);

      // 2. Orientation (HPR) round-trip
      if (Math.abs(basis.forward.z) < 0.999) {
        const hpr = orientationFromQuaternion(q);
        const qFromHpr = quaternionFromOrientation(hpr.heading, hpr.pitch, hpr.roll);
        expect(quaternionAngleDeg(q, qFromHpr)).toBeLessThan(1e-6);
      }
    }
  });

  it("evaluates easeInOutCubic endpoints and symmetry accurately", () => {
    expect(easeInOutCubic(0)).toBe(0);
    expect(easeInOutCubic(0.5)).toBe(0.5);
    expect(easeInOutCubic(1)).toBe(1);
    expect(easeInOutCubic(0.25)).toBeCloseTo(0.0625, 10);
    expect(easeInOutCubic(0.75)).toBeCloseTo(0.9375, 10);
  });
});

describe("CameraRig & 26-zone ViewCube synchronization", () => {
  it("defines exactly 26 distinct ViewCube zones (6 faces, 12 edges, 8 corners)", () => {
    expect(VIEW_CUBE_ZONES).toHaveLength(26);
    expect(VIEW_CUBE_ZONES.filter((z) => z.kind === "face")).toHaveLength(6);
    expect(VIEW_CUBE_ZONES.filter((z) => z.kind === "edge")).toHaveLength(12);
    expect(VIEW_CUBE_ZONES.filter((z) => z.kind === "corner")).toHaveLength(8);

    const keys = new Set(VIEW_CUBE_ZONES.map((z) => `${z.sx},${z.sy},${z.sz}`));
    expect(keys.size).toBe(26);
    expect(keys.has("0,0,0")).toBe(false);
  });

  it("animates all 26 zones over 300 ms with constant target/distance and 0.00° SYNC ERROR", () => {
    let clock = 1000;
    const state = new NavState(new THREE.Vector3(-1, -1, 1), new THREE.Vector3(12, -5, 8), 85);
    const rig = new CameraRig(state, { now: () => clock });
    const mainCam = new THREE.PerspectiveCamera(45, 16 / 9, 0.25, 2000);
    const viewCube = new ViewCube();
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    for (const zone of VIEW_CUBE_ZONES) {
      const expectedQ = quaternionFromViewDirection(zone.direction);
      const expectedHpr = orientationFromQuaternion(expectedQ);

      rig.animateToDirection(zone.direction);
      expect(rig.isAnimating).toBe(true);

      // Mid-animation at 150 ms
      clock += VIEW_ANIMATION_MS / 2;
      rig.update(clock);
      applyNavStateToCamera(state, mainCam);
      viewCube.syncCamera(state.q);
      expect(computeSyncErrorDeg(state.q, mainCam.quaternion, viewCube.camera.quaternion)).toBe(0);

      // Complete at 300 ms
      clock += VIEW_ANIMATION_MS / 2;
      rig.update(clock);
      applyNavStateToCamera(state, mainCam);
      viewCube.syncCamera(state.q);

      expect(rig.isAnimating).toBe(false);
      expect(quaternionAngleDeg(state.q, expectedQ)).toBeLessThan(1e-5);
      const finalHpr = orientationFromQuaternion(state.q);
      expect(Math.abs(finalHpr.pitch - expectedHpr.pitch)).toBeLessThanOrEqual(0.01);
      expect(Math.abs(finalHpr.roll - expectedHpr.roll)).toBeLessThanOrEqual(0.01);
      expect(computeSyncErrorDeg(state.q, mainCam.quaternion, viewCube.camera.quaternion)).toBe(0);

      // Target and distance must never drift
      expect(state.target.x).toBe(12);
      expect(state.target.y).toBe(-5);
      expect(state.target.z).toBe(8);
      expect(state.distance).toBe(85);
    }

    expect(errSpy).not.toHaveBeenCalled();
    errSpy.mockRestore();
    viewCube.dispose();
  });

  it("prevents camera flip (up.z < 0), cancels animation on input, and updates cube in same frame", () => {
    let clock = 0;
    const state = new NavState(new THREE.Vector3(0, -1, 0), new THREE.Vector3(0, 0, 0), 50);
    const rig = new CameraRig(state, { now: () => clock });
    const mainCam = new THREE.PerspectiveCamera(45, 1, 0.1, 1000);
    const viewCube = new ViewCube();

    // Attempt to pitch far past TOP (> 90°) — must reject steps that invert up.z < 0
    for (let i = 0; i < 40; i++) {
      rig.orbitRadians(0, -0.1);
      const { up } = extractBasis(state.q);
      expect(up.z).toBeGreaterThanOrEqual(0);
    }

    // Start an animation, then interrupt with orbit -> animation cancels immediately
    rig.animateToDirection(new THREE.Vector3(1, 0, 0));
    expect(rig.isAnimating).toBe(true);
    clock = 50;
    rig.update(clock);
    rig.orbit(15, 5);
    expect(rig.isAnimating).toBe(false);

    // Same-frame sync check
    applyNavStateToCamera(state, mainCam);
    viewCube.syncCamera(state.q);
    expect(computeSyncErrorDeg(state.q, mainCam.quaternion, viewCube.camera.quaternion)).toBe(0);

    // Zoom changes distance only and recomputes position accurately
    const qBeforeZoom = state.q.clone();
    const distBefore = state.distance;
    rig.zoomByWheel(-120);
    expect(state.distance).toBeLessThan(distBefore);
    expect(quaternionAngleDeg(state.q, qBeforeZoom)).toBe(0);
    applyNavStateToCamera(state, mainCam);
    expect(mainCam.position.distanceTo(state.target)).toBeCloseTo(state.distance, 5);

    viewCube.dispose();
  });

  it("animates ±90° World-Z rotations over 300 ms and flags invariant violations via console.error", () => {
    let clock = 500;
    const state = new NavState(new THREE.Vector3(0, -1, 0), new THREE.Vector3(1, 2, 3), 40);
    const rig = new CameraRig(state, { now: () => clock });

    // Start at FRONT (heading = 0°). Rotating +90° around Z rotates camera CCW around Z -> heading becomes 270°.
    rig.rotateAroundZ(Math.PI / 2);
    clock += VIEW_ANIMATION_MS;
    rig.update(clock);
    expect(orientationFromQuaternion(state.q).heading).toBeCloseTo(270, 2);

    // Rotate -90° around Z returns to heading 0°
    rig.rotateAroundZ(-Math.PI / 2);
    clock += VIEW_ANIMATION_MS;
    rig.update(clock);
    const h = orientationFromQuaternion(state.q).heading;
    expect(Math.min(h, 360 - h)).toBeLessThan(0.01);

    // Invariant check: mutating target during an active animation logs console.error
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    rig.animateToDirection(new THREE.Vector3(1, 0, 0));
    state.distance = 99;
    clock += 100;
    rig.update(clock);
    expect(errSpy).toHaveBeenCalledTimes(1);
    errSpy.mockRestore();
  });

  it("raycasts the ViewCube center onto the facing zone and highlights ONLY that zone in #9FD3FF", () => {
    const viewCube = new ViewCube();
    const frontQ = quaternionFromViewDirection(new THREE.Vector3(0, -1, 0));
    viewCube.syncCamera(frontQ);

    // Canvas 1000px wide -> ViewCube rect is [844..984, 16..156], center = (914, 86)
    const hovered = viewCube.updateHover(914, 86, 1000);
    expect(hovered?.id).toBe("FRONT");

    for (const mesh of viewCube.zoneMeshes) {
      const hex = (mesh.material as THREE.MeshLambertMaterial).color.getHexString().toUpperCase();
      if (mesh.name === "FRONT") {
        expect(hex).toBe("9FD3FF");
      } else {
        expect(hex).toBe("E4E7EA");
      }
    }

    viewCube.clearHover();
    const frontMesh = viewCube.zoneMeshes.find((m) => m.name === "FRONT")!;
    expect((frontMesh.material as THREE.MeshLambertMaterial).color.getHexString().toUpperCase()).toBe("E4E7EA");
    viewCube.dispose();
  });
});