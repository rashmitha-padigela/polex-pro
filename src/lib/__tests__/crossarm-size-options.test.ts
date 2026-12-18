import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { resolveCrossarmFrame } from "@/lib/pole-assembly/mount-geometry";
import { analyzeStructure } from "@/lib/pole-design/analysis-report";
import type { Attachment, PoleState, Span } from "@/components/pole-designer/types";

const ROUTE_SOURCE = readFileSync(
  fileURLToPath(new URL("../../routes/_app.pole-designer.tsx", import.meta.url)),
  "utf8",
);

/** Ascending standard crossarm sizes: 4 ft through 14 ft in 0.5 ft increments. */
const EXPECTED_SIZES = Array.from({ length: 21 }, (_, i) => (40 + i * 5) / 10);

describe("crossarm size options", () => {
  it("generates every 0.5 ft size from 4 ft to 14 ft in ascending order", () => {
    expect(EXPECTED_SIZES).toEqual([4, 4.5, 5, 5.5, 6, 6.5, 7, 7.5, 8, 8.5, 9, 9.5, 10, 10.5, 11, 11.5, 12, 12.5, 13, 13.5, 14]);
    expect(EXPECTED_SIZES).toHaveLength(21);
  });

  it("feeds the Size dropdown from the full generated list", () => {
    const declaration = ROUTE_SOURCE.match(/const CROSSARM_SIZES = [^\n]+/);
    expect(declaration?.[0]).toContain("Array.from");
    expect(declaration?.[0]).toContain("(40 + i * 5) / 10");
    expect(ROUTE_SOURCE).toContain("{CROSSARM_SIZES.map((s) => <option key={s} value={s}>{s} ft</option>)}");
    expect(ROUTE_SOURCE).not.toMatch(/const CROSSARM_SIZES = \[\s*4,\s*6,\s*8,\s*10,\s*12\s*\]/);
  });

  it("drives the 3D crossarm geometry from the selected half-foot size", () => {
    const arm: Attachment = { id: "arm", kind: "crossarm", name: "4.5 ft Tangent Crossarm", heightFromTop: 1.5, rotation_deg: 0, tilt_deg: 0, mountingAngle_deg: 0, props: { size_ft: 4.5, thickness_in: 3.625, material: "Wood", mountSide: "front", insulatorQty: 3 } };
    expect(resolveCrossarmFrame(arm, 34, "wood").length).toBe(4.5);
  });

  it("reports the selected size in crossarm engineering results", () => {
    const armProps = { material: "Wood", thickness_in: 3.625, depth_in: 4.625, size_ft: 4.5, normalStress_psi: 7400, insulatorQty: 3, phaseSpacing_in: 18, _manualRotation: 1 };
    const arm: Attachment = { id: "arm", kind: "crossarm", name: "4.5 ft Tangent Crossarm", heightFromTop: 3, rotation_deg: 0, tilt_deg: 0, mountingAngle_deg: 0, props: armProps };
    const pole = (id: string, x: number): PoleState => ({ id, label: id, type: "wood", species: "SP", poleClass: "4", height_ft: 46, groundEmbed_ft: 6, layoutX_ft: x, layoutZ_ft: 0, topCircumference_in: 21, circumference6ftFromButt_in: 33.5, attributes: { mor_ksi: 8, density_lb_ft3: 50 }, attachments: [{ ...arm, props: { ...armProps } }] });
    const span: Span = { id: "s", fromPoleId: "a", toPoleId: "b", fromRef: "arm:arm:0", toRef: "arm:arm:0", conductorType: "primary", size: "#4 ACSR", sag_ft: 2, tension_lb: 100, span_ft: 200, color: "" };
    const result = analyzeStructure(pole("a", 0), [span], { district: "light", grade: "C", poles: [pole("a", 0), pole("b", 200)] });
    const armResult = result.components.find((c) => c.id === "arm");
    expect(armResult?.usage_pct).toBeGreaterThan(0);
    expect(armResult?.dimensions).toContain("4.5 ft");
  });
});
