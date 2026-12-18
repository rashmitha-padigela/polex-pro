import { describe, expect, it } from "vitest";
import {
  LABEL_SCALE_BOUNDS,
  compassRingShowsDegrees,
  computeLabelScale,
  computeSpriteWorldScale,
  poleLabelTopOffsetFt,
  streetViewLabelFontSize,
  visibleWorldSpan,
} from "../label-scale";

describe("label-scale — bounded dynamic 3D/2D label sizing", () => {
  it("prevents oversized labels on extreme close-up zoom", () => {
    const closeScale = computeLabelScale({ visibleSpanFt: 4, kind: "pole", objectSizeFt: 45 });
    expect(closeScale).toBeLessThanOrEqual(LABEL_SCALE_BOUNDS.maxEffectiveScale);
    expect(closeScale).toBeGreaterThanOrEqual(1.0);
  });

  it("keeps labels readable when zoomed far out", () => {
    const farScale = computeLabelScale({ visibleSpanFt: 900, kind: "pole", objectSizeFt: 45 });
    expect(farScale).toBeGreaterThanOrEqual(LABEL_SCALE_BOUNDS.minEffectiveScale);
    expect(farScale).toBeLessThan(1.0);
  });

  it("produces identical bounded scaling for perspective and orthographic cameras", () => {
    const perspSpan = visibleWorldSpan(
      { isPerspectiveCamera: true, fov: 40, zoom: 1, position: { x: 0, y: 20, z: 80 } },
      { x: 0, y: 20, z: 0 },
    );
    const orthoSpan = visibleWorldSpan(
      { isOrthographicCamera: true, top: perspSpan / 2, bottom: -perspSpan / 2, zoom: 1, position: { x: 0, y: 20, z: 80 } },
      { x: 0, y: 20, z: 0 },
    );
    expect(orthoSpan).toBeCloseTo(perspSpan, 6);
    expect(computeLabelScale({ visibleSpanFt: orthoSpan, kind: "pole", objectSizeFt: 45 })).toBeCloseTo(
      computeLabelScale({ visibleSpanFt: perspSpan, kind: "pole", objectSizeFt: 45 }),
      6,
    );

    // High orthographic zoom (e.g. zoom=50) must never blow up like Drei distanceFactor
    const highZoomOrthoSpan = visibleWorldSpan(
      { isOrthographicCamera: true, top: 200, bottom: -200, zoom: 50, position: { x: 0, y: 20, z: 100 } },
      { x: 0, y: 20, z: 0 },
    );
    expect(computeLabelScale({ visibleSpanFt: highZoomOrthoSpan, kind: "pole", objectSizeFt: 45 })).toBeLessThanOrEqual(
      LABEL_SCALE_BOUNDS.maxEffectiveScale,
    );
  });

  it("scales labels proportionally to object hierarchy (tower >= pole > device/equipment >= connection)", () => {
    const span = 72;
    const tower = computeLabelScale({ visibleSpanFt: span, kind: "tower", objectSizeFt: 75 });
    const pole = computeLabelScale({ visibleSpanFt: span, kind: "pole", objectSizeFt: 45 });
    const device = computeLabelScale({ visibleSpanFt: span, kind: "device", objectSizeFt: 4 });
    const connection = computeLabelScale({ visibleSpanFt: span, kind: "connection", objectSizeFt: 120 });

    expect(tower).toBeGreaterThan(pole);
    expect(pole).toBeGreaterThan(device);
    expect(device).toBeGreaterThanOrEqual(connection);
  });

  it("offsets pole labels cleanly above pole top and top-mounted hardware", () => {
    const shortPoleOffset = poleLabelTopOffsetFt(30, 0);
    const tallPoleOffset = poleLabelTopOffsetFt(65, 0);
    const withTopHardware = poleLabelTopOffsetFt(45, 1.4);

    expect(shortPoleOffset).toBeGreaterThanOrEqual(2.0);
    expect(tallPoleOffset).toBeGreaterThan(shortPoleOffset);
    expect(withTopHardware).toBeCloseTo(poleLabelTopOffsetFt(45, 0) + 1.4, 6);
  });

  it("declutters compass degree labels when the projected ring is too small on screen", () => {
    expect(compassRingShowsDegrees(4, 240, 800)).toBe(false);
    expect(compassRingShowsDegrees(4, 60, 800)).toBe(true);
  });

  it("keeps ENU sprite labels and Street View font sizes strictly bounded", () => {
    const closeSprite = computeSpriteWorldScale({ visibleSpanM: 6, viewportHeightPx: 900, kind: "pole", aspect: 4, objectSizeM: 12 });
    const farSprite = computeSpriteWorldScale({ visibleSpanM: 250, viewportHeightPx: 900, kind: "pole", aspect: 4, objectSizeM: 12 });
    expect(closeSprite.height).toBeGreaterThanOrEqual(0.32);
    expect(closeSprite.height).toBeLessThan(1.0);
    expect(farSprite.height).toBeLessThanOrEqual(3.2);

    expect(streetViewLabelFontSize(3)).toBeLessThanOrEqual(11.5);
    expect(streetViewLabelFontSize(200)).toBeGreaterThanOrEqual(9.5);
  });
});