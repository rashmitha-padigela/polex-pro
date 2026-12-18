import { describe, expect, it } from "vitest";
import {
  buildNetworkTopology,
  FT_TO_M,
  sceneFtToEnuMeters,
  type NetworkPickTarget,
} from "@/nav/network-scene-builder";
import type { PoleState, Span } from "@/components/pole-designer/types";

function makePole(overrides: Partial<PoleState> & { id: string; label: string }): PoleState {
  return {
    type: "wood",
    height_ft: 45,
    poleClass: "3",
    groundEmbed_ft: 6.5,
    layoutX_ft: 0,
    layoutZ_ft: 0,
    attachments: [],
    ...overrides,
  };
}

describe("src/nav/network-scene-builder.ts — Live Design View 3D Network topology", () => {
  it("converts Design View feet (+X East, +Y Up, +Z South) to Z-up ENU meters (+X East, +Y North, +Z Up)", () => {
    const p = sceneFtToEnuMeters(100, 40, -50);
    expect(p.x).toBeCloseTo(100 * FT_TO_M, 6);
    expect(p.y).toBeCloseTo(50 * FT_TO_M, 6); // -Z south => +Y north
    expect(p.z).toBeCloseTo(40 * FT_TO_M, 6); // +Y up => +Z up
  });

  it("builds pickable poles, equipment attachments, and catenary spans from live Design View data", () => {
    const p1 = makePole({
      id: "p1",
      label: "Pole A",
      layoutX_ft: 0,
      layoutZ_ft: 0,
      attachments: [
        {
          id: "arm1",
          kind: "crossarm",
          name: "8 ft Crossarm",
          heightFromTop: 2,
          rotation_deg: 0,
          tilt_deg: 0,
          mountingAngle_deg: 0,
          props: { length_ft: 8, armSlots: 3, insulatorQty: 0 },
        },
        {
          id: "ins1",
          kind: "insulator",
          name: "Pin Insulator",
          heightFromTop: 2,
          rotation_deg: 0,
          tilt_deg: 0,
          mountingAngle_deg: 0,
          props: { parentId: "arm1", armSlot: 1 },
        },
        {
          id: "tx1",
          kind: "transformer",
          name: "25 kVA Transformer",
          heightFromTop: 8,
          rotation_deg: 0,
          tilt_deg: 0,
          mountingAngle_deg: 0,
          props: { mountSide: "front" },
        },
        {
          id: "guy1",
          kind: "guy",
          name: "Down Guy",
          heightFromTop: 4,
          rotation_deg: 180,
          tilt_deg: 0,
          mountingAngle_deg: 0,
          props: { lead_ft: 20 },
        },
      ],
    });

    const p2 = makePole({
      id: "p2",
      label: "Pole B",
      type: "steel",
      layoutX_ft: 120,
      layoutZ_ft: -40,
      attachments: [
        {
          id: "ins2",
          kind: "insulator",
          name: "Pole Top Insulator",
          heightFromTop: 1.5,
          rotation_deg: 0,
          tilt_deg: 0,
          mountingAngle_deg: 0,
          props: {},
        },
      ],
    });

    const span: Span = {
      id: "s1",
      fromPoleId: "p1",
      toPoleId: "p2",
      fromRef: "ins:ins1",
      toRef: "ins:ins2",
      conductorType: "primary",
      size: "336 ACSR",
      sag_ft: 3.2,
      tension_lb: 2400,
      span_ft: 126,
      color: "#202930",
      sagAuto: true,
    };

    const built = buildNetworkTopology({
      poles: [p1, p2],
      spans: [span],
      activePoleId: "p1",
      selectedAttachmentId: "tx1",
      selectedSpanId: "s1",
      baseYLookup: () => 0,
    });

    expect(built.poleCount).toBe(2);
    expect(built.spanCount).toBe(1);
    expect(built.deviceCount).toBe(5);
    expect(built.poleFocusMap.has("p1")).toBe(true);
    expect(built.poleFocusMap.has("p2")).toBe(true);

    // Verify pickable metadata covers poles, attachments, and spans
    const picks = built.pickables.map((o) => o.userData.pick as NetworkPickTarget);
    expect(picks.some((pk) => pk.kind === "pole" && pk.poleId === "p1")).toBe(true);
    expect(picks.some((pk) => pk.kind === "pole" && pk.poleId === "p2")).toBe(true);
    expect(picks.some((pk) => pk.kind === "attachment" && pk.attachmentId === "tx1")).toBe(true);
    expect(picks.some((pk) => pk.kind === "attachment" && pk.attachmentId === "arm1")).toBe(true);
    expect(picks.some((pk) => pk.kind === "attachment" && pk.attachmentId === "guy1")).toBe(true);
    expect(picks.some((pk) => pk.kind === "span" && pk.spanId === "s1")).toBe(true);

    // Center should lie between Pole A (0,0) and Pole B (120ft E, 40ft N)
    expect(built.center.x).toBeCloseTo(60 * FT_TO_M, 0);
    expect(built.center.y).toBeCloseTo(20 * FT_TO_M, 0);
    expect(built.fitDistance).toBeGreaterThan(24);

    built.dispose();
  });

  it("handles an empty project cleanly without NaN coordinates", () => {
    const built = buildNetworkTopology({ poles: [], spans: [], baseYLookup: () => 0 });
    expect(built.poleCount).toBe(0);
    expect(built.spanCount).toBe(0);
    expect(Number.isFinite(built.center.x)).toBe(true);
    expect(Number.isFinite(built.fitDistance)).toBe(true);
    expect(built.minGroundZ).toBe(0);
    built.dispose();
  });
});