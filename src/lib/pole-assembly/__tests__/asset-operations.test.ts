import { describe, expect, it } from "vitest";
import type { PoleState, Span } from "@/components/pole-designer/types";
import {
  clonePolesBundle,
  extractPolesFromDesign,
  movePolesByOffset,
  transferAttachments,
  uniqueLabel,
  validateAssetIntegrity,
} from "../asset-operations";
import { copyEquipmentToClipboard, copyPolesToClipboard, readClipboard } from "../asset-clipboard";

function makeIdGen() {
  let n = 1;
  return () => `gen-${n++}`;
}

function fixtureDesign(): { poles: PoleState[]; spans: Span[] } {
  const poleA: PoleState = {
    id: "pole-a",
    label: "Pole A",
    type: "wood",
    height_ft: 45,
    poleClass: "Class 4",
    species: "SP",
    groundEmbed_ft: 6.5,
    layoutX_ft: 0,
    layoutZ_ft: 0,
    gpsLat: 39.7684,
    gpsLng: -86.1581,
    attributes: { propertySet: "WOOD-45-4", stockNumber: "P45C4" },
    attachments: [
      { id: "arm-a", kind: "crossarm", name: "8ft Crossarm", heightFromTop: 2, rotation_deg: 0, tilt_deg: 0, mountingAngle_deg: 0, props: { length_ft: 8, slots: 3 } },
      { id: "ins-a1", kind: "insulator", name: "Pin Insulator A", heightFromTop: 2, rotation_deg: 0, tilt_deg: 0, mountingAngle_deg: 0, props: { crossarmId: "arm-a", slot: 0, phase: "A", mount: "crossarm" } },
      { id: "xfmr-a", kind: "transformer", name: "50 kVA Transformer", heightFromTop: 8, rotation_deg: 90, tilt_deg: 0, mountingAngle_deg: 90, props: { kva: 50 } },
      { id: "guy-a", kind: "guy", name: "Down Guy", heightFromTop: 6, rotation_deg: 180, tilt_deg: 0, mountingAngle_deg: 180, props: { leadLength_ft: 20, anchorX_ft: -20, anchorZ_ft: 0 } },
    ],
    hangingCables: [
      { id: "hc-a1", label: "Drop 1", mode: "span", size: "1/0 ACSR", mountRef: "ins:ins-a1", heightFromTop_ft: 2, distance_ft: 60, sag_ft: 1.5, tension_lb: 400, direction_deg: 45 },
    ],
    assets: [
      { id: "doc-pole-a", kind: "document", name: "pole-a-inspection.pdf", mimeType: "application/pdf", addedAt: "2026-12-01T00:00:00Z" },
      { id: "img-xfmr-a", kind: "image", name: "xfmr-nameplate.jpg", mimeType: "image/jpeg", attachmentId: "xfmr-a", dataUrl: "data:image/jpeg;base64,abc", addedAt: "2026-12-01T00:00:00Z" },
    ],
  };
  const poleB: PoleState = {
    id: "pole-b",
    label: "Pole B",
    type: "wood",
    height_ft: 45,
    poleClass: "Class 4",
    species: "SP",
    groundEmbed_ft: 6.5,
    layoutX_ft: 150,
    layoutZ_ft: 0,
    attachments: [
      { id: "arm-b", kind: "crossarm", name: "8ft Crossarm", heightFromTop: 2, rotation_deg: 0, tilt_deg: 0, mountingAngle_deg: 0, props: { length_ft: 8, slots: 3 } },
      { id: "ins-b1", kind: "insulator", name: "Pin Insulator B", heightFromTop: 2, rotation_deg: 0, tilt_deg: 0, mountingAngle_deg: 0, props: { crossarmId: "arm-b", slot: 0, phase: "A", mount: "crossarm" } },
    ],
  };
  const poleC: PoleState = {
    id: "pole-c",
    label: "Pole C",
    type: "steel",
    height_ft: 30,
    poleClass: "H1",
    groundEmbed_ft: 5,
    layoutX_ft: 300,
    layoutZ_ft: 0,
    attachments: [
      { id: "ins-c1", kind: "insulator", name: "Pin Insulator C", heightFromTop: 2, rotation_deg: 0, tilt_deg: 0, mountingAngle_deg: 0, props: { crossarmId: "", phase: "A" } },
    ],
  };
  const spans: Span[] = [
    { id: "span-ab", fromPoleId: "pole-a", toPoleId: "pole-b", fromRef: "ins:ins-a1", toRef: "ins:ins-b1", conductorType: "primary", size: "1/0 ACSR", sag_ft: 2.1, tension_lb: 1200, span_ft: 150, color: "#0ea5e9" },
    { id: "span-bc", fromPoleId: "pole-b", toPoleId: "pole-c", fromRef: "ins:ins-b1", toRef: "ins:ins-c1", conductorType: "primary", size: "1/0 ACSR", sag_ft: 2.1, tension_lb: 1200, span_ft: 150, color: "#0ea5e9" },
  ];
  return { poles: [poleA, poleB, poleC], spans };
}

describe("Pole and Equipment Copy, Move, Duplicate, and Clone", () => {
  it("clones multiple poles with unique IDs, remapped crossarm->insulator links, hanging cables, assets, guy anchors, and intra-selection spans", () => {
    const { poles, spans } = fixtureDesign();
    const res = clonePolesBundle(poles, spans, ["pole-a", "pole-b"], {
      offset: { dx_ft: 40, dz_ft: 15, dLat: 0.001, dLng: -0.002 },
      nextId: makeIdGen(),
    });

    expect(res.poles).toHaveLength(2);
    expect(res.spans).toHaveLength(1);
    expect(res.omittedBoundarySpans).toBe(1);

    const copyA = res.poles[0]!;
    const copyB = res.poles[1]!;
    expect(copyA.id).not.toBe("pole-a");
    expect(copyA.label).toBe("Pole A (Copy)");
    expect(copyA.layoutX_ft).toBe(40);
    expect(copyA.layoutZ_ft).toBe(15);
    expect(copyA.gpsLat).toBeCloseTo(39.7694, 5);
    expect(copyA.gpsLng).toBeCloseTo(-86.1601, 5);

    const armCopy = copyA.attachments.find((a) => a.kind === "crossarm")!;
    const insCopy = copyA.attachments.find((a) => a.kind === "insulator")!;
    const xfmrCopy = copyA.attachments.find((a) => a.kind === "transformer")!;
    const guyCopy = copyA.attachments.find((a) => a.kind === "guy")!;
    expect(insCopy.props.crossarmId).toBe(armCopy.id);
    expect(guyCopy.props.anchorX_ft).toBe(20);
    expect(guyCopy.props.anchorZ_ft).toBe(15);

    expect(copyA.hangingCables?.[0]?.id).not.toBe("hc-a1");
    expect(copyA.hangingCables?.[0]?.mountRef).toBe(`ins:${insCopy.id}`);

    const imgAsset = copyA.assets?.find((a) => a.name === "xfmr-nameplate.jpg");
    expect(imgAsset?.id).not.toBe("img-xfmr-a");
    expect(imgAsset?.attachmentId).toBe(xfmrCopy.id);
    expect(copyA.assets?.find((a) => a.name === "pole-a-inspection.pdf")?.attachmentId).toBeUndefined();

    const spanCopy = res.spans[0]!;
    expect(spanCopy.fromPoleId).toBe(copyA.id);
    expect(spanCopy.toPoleId).toBe(copyB.id);
    expect(spanCopy.fromRef).toBe(`ins:${insCopy.id}`);
    expect(spanCopy.toRef).toBe(`ins:${copyB.attachments.find((a) => a.kind === "insulator")!.id}`);

    expect(validateAssetIntegrity([...poles, ...res.poles], [...spans, ...res.spans])).toEqual([]);
  });

  it("moves poles by spatial offset, shifts guy anchors, and updates connected span lengths", () => {
    const { poles, spans } = fixtureDesign();
    const moved = movePolesByOffset(poles, spans, ["pole-a"], { dx_ft: -50, dz_ft: 0 });
    const movedA = moved.poles.find((p) => p.id === "pole-a")!;
    expect(movedA.layoutX_ft).toBe(-50);
    expect(movedA.attachments.find((a) => a.kind === "guy")?.props.anchorX_ft).toBe(-70);
    expect(moved.spans.find((s) => s.id === "span-ab")?.span_ft).toBe(200);
    expect(moved.spans.find((s) => s.id === "span-bc")?.span_ft).toBe(150);
    expect(validateAssetIntegrity(moved.poles, moved.spans)).toEqual([]);
  });

  it("extracts moved poles cleanly and prunes cross-boundary spans with zero orphans", () => {
    const { poles, spans } = fixtureDesign();
    const extracted = extractPolesFromDesign(poles, spans, ["pole-a", "pole-b"]);
    expect(extracted.poles.map((p) => p.id)).toEqual(["pole-c"]);
    expect(extracted.spans).toEqual([]);
    expect(extracted.removedBoundarySpans).toBe(1);
    expect(validateAssetIntegrity(extracted.poles, extracted.spans)).toEqual([]);
  });

  it("copies a crossarm with its mounted child insulators and hanging cables to another pole, clamping heights cleanly", () => {
    const { poles, spans } = fixtureDesign();
    const poleA = poles[0]!;
    const poleC = poles[2]!;
    const res = transferAttachments(poleA, poleC, spans, ["arm-a"], { mode: "copy", heightOffset_ft: 25, nextId: makeIdGen() });
    expect(res.createdAttachmentIds).toHaveLength(2); // crossarm + child insulator
    const newArm = res.targetPole.attachments.find((a) => a.kind === "crossarm")!;
    const newIns = res.targetPole.attachments.find((a) => a.id !== "ins-c1" && a.kind === "insulator")!;
    expect(newIns.props.crossarmId).toBe(newArm.id);
    expect(newArm.heightFromTop).toBe(24.5); // clamped to aboveGroundHeight(30 - 5) - 0.5
    expect(res.targetPole.hangingCables?.[0]?.mountRef).toBe(`ins:${newIns.id}`);
    expect(validateAssetIntegrity([poleA, poles[1]!, res.targetPole], spans)).toEqual([]);
  });

  it("moves equipment with linked image assets to another pole and cleans detached spans", () => {
    const { poles, spans } = fixtureDesign();
    const poleA = poles[0]!;
    const poleB = poles[1]!;
    const res = transferAttachments(poleA, poleB, spans, ["xfmr-a", "arm-a"], { mode: "move", nextId: makeIdGen() });
    expect(res.sourcePole.attachments.some((a) => a.id === "xfmr-a" || a.id === "arm-a" || a.id === "ins-a1")).toBe(false);
    expect(res.sourcePole.assets?.some((a) => a.id === "img-xfmr-a")).toBe(false);
    expect(res.sourcePole.assets?.some((a) => a.id === "doc-pole-a")).toBe(true); // pole-level doc stays
    expect(res.transferredAssetCount).toBe(1);
    expect(res.detachedSpanCount).toBe(1); // span-ab detached cleanly
    const movedXfmr = res.targetPole.attachments.find((a) => a.kind === "transformer")!;
    expect(res.targetPole.assets?.find((a) => a.name === "xfmr-nameplate.jpg")?.attachmentId).toBe(movedXfmr.id);
    expect(validateAssetIntegrity([res.sourcePole, res.targetPole, poles[2]!], res.sourceSpans)).toEqual([]);
  });

  it("rejects invalid NaN offsets and same-pole move", () => {
    const { poles, spans } = fixtureDesign();
    expect(() => clonePolesBundle(poles, spans, ["pole-a"], { offset: { dx_ft: Number.NaN } })).toThrow(/finite/);
    expect(() => transferAttachments(poles[0]!, poles[0]!, spans, ["xfmr-a"], { mode: "move" })).toThrow(/different destination pole/);
  });

  it("detects orphaned crossarm, hanging cable, span, and asset references", () => {
    const { poles, spans } = fixtureDesign();
    const brokenPole: PoleState = {
      ...poles[0]!,
      attachments: poles[0]!.attachments.filter((a) => a.id !== "arm-a"),
    };
    const errs = validateAssetIntegrity([brokenPole, poles[1]!, poles[2]!], spans);
    expect(errs.some((e) => e.includes("missing crossarm arm-a"))).toBe(true);

    const brokenAssetPole: PoleState = {
      ...poles[0]!,
      assets: [{ id: "bad-doc", kind: "document", name: "orphan.pdf", mimeType: "application/pdf", attachmentId: "missing-att", addedAt: "2026-12-01T00:00:00Z" }],
    };
    expect(validateAssetIntegrity([brokenAssetPole], []).some((e) => e.includes("missing attachment missing-att"))).toBe(true);
  });

  it("generates collision-free copy labels across repeated duplicates and detaches standalone insulators safely across poles", () => {
    expect(uniqueLabel("Pole A", ["Pole A"])).toBe("Pole A (Copy)");
    expect(uniqueLabel("Pole A (Copy)", ["Pole A", "Pole A (Copy)"])).toBe("Pole A (Copy 2)");
    expect(uniqueLabel("Pole A", ["Pole A", "Pole A (Copy)", "Pole A (Copy 2)"])).toBe("Pole A (Copy 3)");

    const { poles, spans } = fixtureDesign();
    const res = transferAttachments(poles[0]!, poles[2]!, spans, ["ins-a1"], { mode: "copy", nextId: makeIdGen() });
    const copiedIns = res.targetPole.attachments.find((a) => a.id === res.createdAttachmentIds[0])!;
    expect(copiedIns.props.crossarmId).toBe("");
    expect(copiedIns.props.mount).toBe("pole-side");
    expect(validateAssetIntegrity([poles[0]!, poles[1]!, res.targetPole], spans)).toEqual([]);
  });

  it("round-trips poles and equipment bundles (with child insulators and assets) through clipboard storage", () => {
    const store = new Map<string, string>();
    const prevWindow = globalThis.window;
    Object.defineProperty(globalThis, "window", {
      configurable: true,
      value: {
        localStorage: {
          getItem: (k: string) => store.get(k) ?? null,
          setItem: (k: string, v: string) => { store.set(k, v); },
        },
      },
    });
    try {
      const { poles, spans } = fixtureDesign();
      copyPolesToClipboard(poles, spans, ["pole-a", "pole-b"], "proj-1");
      const poleClip = readClipboard();
      expect(poleClip?.kind).toBe("poles");
      if (poleClip?.kind === "poles") {
        expect(poleClip.poles).toHaveLength(2);
        expect(poleClip.spans).toHaveLength(1);
        expect(poleClip.poles[0]?.assets).toHaveLength(2);
      }

      copyEquipmentToClipboard(poles[0]!, ["arm-a"], "proj-1");
      const eqClip = readClipboard();
      expect(eqClip?.kind).toBe("equipment");
      if (eqClip?.kind === "equipment") {
        expect(eqClip.attachments.map((a) => a.id)).toEqual(["arm-a", "ins-a1"]);
        expect(eqClip.hangingCables).toHaveLength(1);
      }
    } finally {
      Object.defineProperty(globalThis, "window", { configurable: true, value: prevWindow });
    }
  });
});