import { describe, expect, it } from "vitest";
import { aboveGroundHeight, type Attachment, type PoleState, type Span } from "@/components/pole-designer/types";
import { alignedAttachments, crossarmAlignment } from "../span-alignment";
import { autoUntangleCircuit, geometricCrossings, POLE_SWEEP_MARGIN_FT, spanEnds, spanPoleConflicts, swipeOutSpans } from "@/components/pole-designer/conductor-swipe";
import { buildExportPoleGeometry, resolveEndpointLocal } from "@/lib/exporters/scene-geometry";
import { rotatePoleOffset } from "../pole-frame";
import { buildDxf, validateDxfText } from "@/lib/exporters/dxf";
import { buildKml } from "@/lib/exporters/kmz";

function pole(id: string, x: number, z = 0, qty = 3): PoleState {
  const arm: Attachment = { id: "arm", kind: "crossarm", name: "Arm", heightFromTop: 4, rotation_deg: 0, tilt_deg: 0, mountingAngle_deg: 0, props: { mountSide: "front", size_ft: 8, insulatorQty: qty } };
  return { id, label: id, type: "wood", height_ft: 40, groundEmbed_ft: 6, poleClass: "4", species: "Pine", layoutX_ft: x, layoutZ_ft: z, groundElevation_ft: 0, attachments: [arm] };
}
function wires(a = "a", b = "b", qty = 3): Span[] {
  return Array.from({ length: qty }, (_, i) => ({ id: `${a}-${b}-${i}`, fromPoleId: a, toPoleId: b, fromRef: `arm:arm:${i}`, toRef: `arm:arm:${i}`, conductorType: "primary", size: "336 ACSR", sag_ft: 2, tension_lb: 1200, span_ft: 100, color: "teal", phase: ["A", "B", "C"][i % 3], _manualEdit: true }));
}

describe("conductor Swipe Out and shared crossarm alignment", () => {
  it.each([2, 3, 4])("mirrors %i pins and preserves every non-endpoint field", qty => {
    const poles = [pole("a", 0, 0, qty), pole("b", 100, 0, qty)], spans = wires("a", "b", qty);
    const changed = swipeOutSpans(poles, spans, spans[0].id);
    expect(changed.map(s => s.toRef)).toEqual(Array.from({ length: qty }, (_, i) => `arm:arm:${qty - i - 1}`));
    changed.forEach((s, i) => expect({ ...s, toRef: spans[i].toRef }).toEqual(spans[i]));
    expect(swipeOutSpans(poles, changed, spans[0].id)).toEqual(spans);
  });
  it("cycles three pins without relabeling phases", () => {
    const spans = wires(), result = swipeOutSpans([pole("a", 0), pole("b", 100)], spans, spans[0].id, "cycle");
    expect(result.map(s => s.toRef)).toEqual(["arm:arm:1", "arm:arm:2", "arm:arm:0"]);
    expect(result.map(s => s.phase)).toEqual(["A", "B", "C"]);
  });
  it("mirrors six pins within independent three-pin circuits", () => {
    const poles = [pole("a", 0, 0, 6), pole("b", 100, 0, 6)], spans = wires("a", "b", 6);
    const first = swipeOutSpans(poles, spans, spans[0].id), second = swipeOutSpans(poles, first, spans[3].id);
    expect(second.map(s => s.toRef)).toEqual([2, 1, 0, 5, 4, 3].map(i => `arm:arm:${i}`));
  });
  it("handles reversed stored span directions", () => {
    const spans = wires(); spans[2] = { ...spans[2], fromPoleId: "b", toPoleId: "a" };
    const result = swipeOutSpans([pole("a", 0), pole("b", 100)], spans, spans[0].id);
    expect(result[0].toRef).toBe("arm:arm:2"); expect(result[2].fromRef).toBe("arm:arm:0");
  });
  it("aligns a tangent arm perpendicular even with unequal lengths and duplicated phase spans", () => {
    const poles = [pole("a", -50), pole("b", 0), pole("c", 200)], spans = [...wires("a", "b"), ...wires("b", "c")];
    const result = crossarmAlignment(poles[1], poles, spans, poles[1].attachments[0]);
    expect(result).toEqual({ yaw: 90, mode: "Tangent" });
  });
  it("uses the 15-degree travel bisector of a 30-degree deviation", () => {
    const poles = [pole("a", -100), pole("b", 0), pole("c", 100 * Math.cos(Math.PI / 6), 50)], spans = [...wires("a", "b"), ...wires("b", "c")];
    const result = crossarmAlignment(poles[1], poles, spans);
    expect(result.yaw).toBeCloseTo(75); expect(result.mode).toBe("Bisector");
  });
  it("compensates pole heading and mount side once", () => {
    const poles = [pole("a", 0), pole("b", 100)]; poles[0].headingDeg = 270;
    poles[0].attachments[0].props.mountSide = "right";
    const arm = alignedAttachments(poles[0], poles, wires())[0];
    const frame = buildExportPoleGeometry(poles[0], poles, wires()).crossarms[0].frame;
    expect(arm.rotation_deg).toBe(270); expect(Math.abs(frame.axis.x)).toBeCloseTo(0); expect(Math.abs(frame.axis.z)).toBeCloseTo(1);
  });
  it("preserves manual locks and rejects branched or coincident framing", () => {
    const poles = [pole("a", 0), pole("b", 100), pole("c", 0, 100), pole("d", -100)];
    const spans = [...wires("a", "b"), ...wires("a", "c"), ...wires("a", "d")];
    expect(crossarmAlignment(poles[0], poles, spans).yaw).toBeNull();
    poles[0].attachments[0].props._manualRotation = 1;
    expect(alignedAttachments(poles[0], poles, wires())[0].rotation_deg).toBe(0);
    expect(crossarmAlignment(poles[0], [poles[0], pole("b", 0)], wires()).yaw).toBeNull();
  });
  it("detects pole shaft penetration with the specified 0.25 ft margin", () => {
    expect(POLE_SWEEP_MARGIN_FT).toBe(0.25);
    const poles = [pole("a", 0), pole("b", 100), pole("obstacle", 50, 3.4)], spans = wires();
    expect(spanPoleConflicts(poles, spans, spans[0])).toContain("obstacle");
    expect(spanPoleConflicts(poles.slice(0, 2), spans, spans[0])).toEqual([]);
  });
  it("untangles a ten-pole reversed-pin circuit and leaves no crossings", () => {
    const poles = Array.from({ length: 10 }, (_, i) => pole(`p${i}`, i * 100, 0, 2));
    const spans = poles.slice(1).flatMap((_, i) => wires(`p${i}`, `p${i + 1}`, 2).map(s => ({ ...s, toRef: `arm:arm:${1 - Number(s.toRef.split(":")[2])}` })));
    expect(geometricCrossings(poles, spans).length).toBeGreaterThan(0);
    const result = autoUntangleCircuit(poles, spans);
    expect(result.changed).toBeGreaterThan(0); expect(geometricCrossings(poles, result.spans)).toEqual([]); expect(result.unresolved).toEqual([]);
    expect(result.spans.map(s => s.phase)).toEqual(spans.map(s => s.phase));
  });
  it("reports impossible framing instead of promising zero clipping", () => {
    const poles = [pole("a", 0), pole("b", 100), pole("obstacle", 50)], spans = wires();
    // Centre pin remains directly above the obstacle for every permutation.
    expect(autoUntangleCircuit(poles, spans).unresolved.length).toBeGreaterThan(0);
  });
  it("uses identical scene and export terminals after a swipe and heading change", () => {
    const poles = [pole("a", 0), pole("b", 100)]; poles[1].headingDeg = 123;
    const spans = swipeOutSpans(poles, wires(), "a-b-0"), ends = spanEnds(poles, spans, spans[0]);
    const p = poles[1], scene = buildExportPoleGeometry(p, poles, spans), endpoint = resolveEndpointLocal(spans[0].toRef, scene.attachments, aboveGroundHeight(p), p.type, p);
    expect(ends).not.toBeNull(); expect(endpoint).not.toBeNull();
    if (!ends || !endpoint) throw new Error("Missing real terminal");
    const transformed = rotatePoleOffset(endpoint, p);
    expect(ends[1].x).toBe(transformed.x + p.layoutX_ft); expect(ends[1].z).toBe(transformed.z + (p.layoutZ_ft ?? 0));
  });
  it("exports changed pin mapping to valid DXF and KMZ content without mutating the design", () => {
    const poles = [pole("a", 0, 0, 2), pole("b", 100, 0, 2)];
    poles.forEach((p, i) => { p.gpsLat = 35; p.gpsLng = -80 + i * 0.0003; });
    const spans = wires("a", "b", 2), next = swipeOutSpans(poles, spans, spans[0].id), original = JSON.stringify({ poles, next });
    const before = buildDxf(poles, spans, { layout: "plan", crs: "EPSG:3857" });
    const after = buildDxf(poles, next, { layout: "plan", crs: "EPSG:3857" });
    expect(after).not.toBe(before);
    expect(validateDxfText(after).issues.filter(i => i.severity === "error")).toEqual([]);
    expect(buildKml(poles, next)).not.toBe(buildKml(poles, spans));
    expect(JSON.stringify({ poles, next })).toBe(original);
  });
});