import { describe, expect, it } from "vitest";
import { Quaternion, Vector3 } from "three";
import { azimuthVector, azimuthToPoleHeading, bearingOutward, cameraAzimuth, cubeDirection, interpolateView, poleHeadingToAzimuth, vectorAzimuth, viewQuaternion, wrapDegrees } from "../design-orientation";

describe("Shared CAD orientation frame", () => {
  it.each([[0, 0, -1], [90, 1, 0], [180, 0, 1], [270, -1, 0], [360, 0, -1]])("maps bearing %s to East +X / North -Z", (degrees, x, z) => {
    const v = azimuthVector(degrees);
    expect(v.x).toBeCloseTo(x); expect(v.y).toBe(0); expect(v.z).toBeCloseTo(z);
    expect(vectorAzimuth(v)).toBeCloseTo(wrapDegrees(degrees));
  });
  it.each([0, 90, 180, 270, 360, -90, 720])("compass and quaternion agree at %s degrees", degrees => {
    const outward = bearingOutward(new Vector3(4, 3, 5), degrees);
    const q = viewQuaternion(outward);
    expect(cameraAzimuth(q)).toBeCloseTo(wrapDegrees(degrees));
    expect(outward.y).toBeCloseTo(3 / Math.sqrt(50));
  });
  it("preserves stored device headings and the actual assembly rotation", () => {
    for (const heading of [0, 45, 90, 180, 270, 359, 360]) {
      const body = new Vector3(1, 0, 0).applyAxisAngle(new Vector3(0, 1, 0), -heading * Math.PI / 180);
      expect(vectorAzimuth(body)).toBeCloseTo(poleHeadingToAzimuth(heading));
      expect(azimuthToPoleHeading(poleHeadingToAzimuth(heading))).toBe(wrapDegrees(heading));
    }
  });
  it("represents all 6 faces, 12 edges and 8 corners without incorrect axis signs", () => {
    let count = 0;
    for (const x of [-1, 0, 1]) for (const y of [-1, 0, 1]) for (const z of [-1, 0, 1]) {
      if (x === 0 && y === 0 && z === 0) continue;
      const position = new Vector3(x, y, z);
      const dir = cubeDirection(position);
      if (!dir) throw new Error("Missing cube direction");
      const q = viewQuaternion(dir);
      expect(new Vector3(0, 0, 1).applyQuaternion(q).distanceTo(dir)).toBeLessThan(1e-8);
      expect(q.length()).toBeCloseTo(1);
      count++;
    }
    expect(count).toBe(26);
    expect(cubeDirection(new Vector3(), new Vector3(0, 0, 1))?.toArray()).toEqual([0, 0, 1]);
    expect(cubeDirection(new Vector3())).toBeNull();
  });
  it.each([1, -1])("top/bottom %s has a stable North-up basis without gimbal lock", y => {
    const q = viewQuaternion(new Vector3(0, y, 0));
    expect(new Vector3(0, 0, -1).applyQuaternion(q).y).toBeCloseTo(-y);
    expect(new Vector3(0, 1, 0).applyQuaternion(q).z).toBeCloseTo(-1);
    expect(cameraAzimuth(q)).toBeCloseTo(0);
    expect(cameraAzimuth(viewQuaternion(bearingOutward(new Vector3(0, y * 50, 0), 270)))).toBeCloseTo(270);
  });
  it("does not cross the target during a 180-degree camera transition", () => {
    const q0 = viewQuaternion(new Vector3(0, 0, 1));
    const q1 = viewQuaternion(new Vector3(0, 0, -1));
    for (let t = 0; t <= 1; t += 0.05) {
      const v = interpolateView(q0, q1, 50, 50, t);
      expect(v.offset.length()).toBeCloseTo(50);
      expect(v.quaternion.length()).toBeCloseTo(1);
    }
  });
  it.each([[359, 1], [1, 359]])("uses the shortest wraparound path %s to %s", (start, end) => {
    const q0 = viewQuaternion(azimuthVector(start).negate());
    const q1 = viewQuaternion(azimuthVector(end).negate());
    const mid = interpolateView(q0, q1, 10, 20, 0.5);
    expect(mid.offset.length()).toBeCloseTo(15);
    const angle = cameraAzimuth(mid.quaternion);
    expect(Math.min(angle, 360 - angle)).toBeLessThan(1e-6);
    expect(q0.angleTo(q1) * 180 / Math.PI).toBeCloseTo(2);
  });
  it("normalizes quaternion antipodes without a spin", () => {
    const q = new Quaternion(0, 0, 0, -1);
    expect(interpolateView(new Quaternion(), q, 10, 10, 0.5).offset.toArray()).toEqual([0, 0, 10]);
  });
  it("reports invalid or vertical azimuths without inventing a planar direction", () => {
    expect(vectorAzimuth(new Vector3(NaN, 0, 0))).toBeNull();
    expect(vectorAzimuth(new Vector3(0, 1, 0))).toBeNull();
  });
});