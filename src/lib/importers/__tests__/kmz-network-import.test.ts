// @vitest-environment jsdom
import { describe, it, expect } from "vitest";
import { buildKml } from "@/lib/exporters/kmz";
import { parseKml } from "../kml";
import { hasKmzNetwork, reconstructNetworkFromKml } from "../kmz-network";
import type { PoleState, Span, Attachment } from "@/components/pole-designer/types";

let n = 0;
const uid = () => `id${++n}`;

function arm(id: string): Attachment {
  return {
    id, kind: "crossarm", name: "8 ft Tangent Crossarm", heightFromTop: 1.5,
    rotation_deg: 15, tilt_deg: 0, mountingAngle_deg: 0,
    props: { size_ft: 8, thickness_in: 4.75, material: "Wood", mountSide: "front", insulatorQty: 3, armSlots: 3, phaseSpacing_in: 30 },
  };
}

function ins(id: string, armId: string, slot: number, phase: string): Attachment {
  return {
    id, kind: "insulator", name: "Pin Insulator", heightFromTop: 1.2,
    rotation_deg: 0, tilt_deg: 0, mountingAngle_deg: 0,
    props: { type: "Pin Insulator", mount: "crossarm", crossarmId: armId, slot, phase },
  };
}

function pole(id: string, label: string, lat: number, lng: number, atts: Attachment[]): PoleState {
  return {
    id, label, type: "wood", height_ft: 40, poleClass: "4", species: "Southern Pine",
    groundEmbed_ft: 6, gpsLat: lat, gpsLng: lng, attachments: atts,
    layoutX_ft: 0, layoutZ_ft: 0, groundElevation_ft: 120, elevationSource: "google",
  };
}

function fixture(): { poles: PoleState[]; spans: Span[] } {
  const a1 = arm("a1"), a2 = arm("a2");
  const p1 = pole("p1", "Pole A", 34.05, -118.25, [
    a1, ins("i1", "a1", 0, "A"), ins("i2", "a1", 1, "B"), ins("i3", "a1", 2, "C"),
    {
      id: "t1", kind: "transformer", name: "25 kVA Transformer", heightFromTop: 8,
      rotation_deg: 0, tilt_deg: 0, mountingAngle_deg: 0,
      props: { kva: 25, mountSide: "front" },
    },
  ]);
  const p2 = pole("p2", "Pole B", 34.0508, -118.2492, [
    a2, ins("i4", "a2", 0, "A"), ins("i5", "a2", 1, "B"), ins("i6", "a2", 2, "C"),
  ]);
  const spans: Span[] = [
    { id: "s1", fromPoleId: "p1", toPoleId: "p2", fromRef: "ins:i1", toRef: "ins:i4",
      conductorType: "primary", size: "336 ACSR", sag_ft: 2.5, tension_lb: 2600, span_ft: 180, color: "#111827", phase: "A" },
    { id: "s2", fromPoleId: "p1", toPoleId: "p2", fromRef: "ins:i2", toRef: "ins:i5",
      conductorType: "primary", size: "336 ACSR", sag_ft: 2.5, tension_lb: 2600, span_ft: 180, color: "#111827", phase: "B" },
  ];
  return { poles: [p1, p2], spans };
}

async function roundTrip() {
  const { poles, spans } = fixture();
  const kml = buildKml(poles, spans, "Test Network");
  const parsed = await parseKml(new File([kml], "net.kml"), kml);
  expect(hasKmzNetwork(parsed.featureCollection)).toBe(true);
  return { source: { poles, spans }, rebuilt: reconstructNetworkFromKml(parsed.featureCollection, uid) };
}

describe("KMZ network import", () => {
  it("rebuilds poles with coordinates and attributes", async () => {
    const { rebuilt } = await roundTrip();
    expect(rebuilt.report.poles).toBe(2);
    const a = rebuilt.poles.find((p) => p.label === "Pole A")!;
    expect(a.gpsLat).toBeCloseTo(34.05, 7);
    expect(a.gpsLng).toBeCloseTo(-118.25, 7);
    expect(a.height_ft).toBe(40);
    expect(a.poleClass).toBe("4");
    expect(a.groundElevation_ft).toBeCloseTo(120, 3);
  });

  it("rebuilds cross-arms, insulators and equipment once each", async () => {
    const { rebuilt } = await roundTrip();
    expect(rebuilt.report.crossarms).toBe(2);
    expect(rebuilt.report.insulators).toBe(6);
    expect(rebuilt.report.equipment).toBe(1);
    expect(rebuilt.report.unresolvedInsulatorParents).toBe(0);
  });

  it("keeps each insulator mounted on its own cross-arm", async () => {
    const { rebuilt } = await roundTrip();
    for (const p of rebuilt.poles) {
      const armIds = p.attachments.filter((x) => x.kind === "crossarm").map((x) => x.id);
      const insulators = p.attachments.filter((x) => x.kind === "insulator");
      expect(insulators).toHaveLength(3);
      for (const i of insulators) {
        expect(i.props.mount).toBe("crossarm");
        expect(armIds).toContain(String(i.props.crossarmId));
      }
      expect(new Set(insulators.map((i) => i.props.slot)).size).toBe(3);
    }
  });

  it("rebuilds wires attached to the same insulators", async () => {
    const { rebuilt } = await roundTrip();
    expect(rebuilt.report.conductors).toBe(2);
    expect(rebuilt.report.skippedConductors).toBe(0);
    const poleIds = new Set(rebuilt.poles.map((p) => p.id));
    const attIds = new Set(rebuilt.poles.flatMap((p) => p.attachments.map((a) => a.id)));
    for (const s of rebuilt.spans) {
      expect(poleIds.has(s.fromPoleId)).toBe(true);
      expect(poleIds.has(s.toPoleId)).toBe(true);
      expect(attIds.has(s.fromRef.split(":")[1])).toBe(true);
      expect(attIds.has(s.toRef.split(":")[1])).toBe(true);
      expect(s.sag_ft).toBeCloseTo(2.5, 4);
      expect(s.conductorType).toBe("primary");
    }
    expect(rebuilt.spans.map((s) => s.phase).sort()).toEqual(["A", "B"]);
  });

  it("assigns fresh unique ids to every object", async () => {
    const { source, rebuilt } = await roundTrip();
    const ids = [
      ...rebuilt.poles.map((p) => p.id),
      ...rebuilt.poles.flatMap((p) => p.attachments.map((a) => a.id)),
      ...rebuilt.spans.map((s) => s.id),
    ];
    expect(new Set(ids).size).toBe(ids.length);
    const sourceIds = new Set([
      ...source.poles.map((p) => p.id),
      ...source.poles.flatMap((p) => p.attachments.map((a) => a.id)),
    ]);
    for (const id of ids) expect(sourceIds.has(id)).toBe(false);
  });
});
