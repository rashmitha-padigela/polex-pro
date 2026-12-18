import { describe, it, expect } from "vitest";
import { buildScheduleDesign, type PoleSchedule } from "../pole-schedule";
import {
  collectScheduleInsulators, detectDrawingInsulators,
  applyInsulatorSelection, attachmentsForDrawingInsulators,
} from "../insulators";
import type { FeatureCollection, Geometry } from "geojson";
import type { EngineeringFeatureProperties } from "@/lib/importers/types";

const schedule = (over: Partial<PoleSchedule> = {}): PoleSchedule => ({
  filename: "s.xlsx",
  poles: [
    { row: 1, poleNumber: "P1", lat: 40, lng: -80, height_ft: 40, extra: {} },
    { row: 2, poleNumber: "P2", lat: 40.001, lng: -80, height_ft: 40, extra: {} },
  ],
  equipment: [],
  guys: [],
  conductors: [
    { row: 1, from: "P1", to: "P2", size: "336.4 ACSR", primary: 3, transmission: 0, neutral: 1, communication: 0 } as never,
  ],
  issues: [],
  sheetsSeen: [],
  ...over,
} as unknown as PoleSchedule);

describe("network import — insulators", () => {
  it("creates one independent insulator per crossarm position on every pole", () => {
    const b = buildScheduleDesign(schedule());
    const found = collectScheduleInsulators(b.poles);
    expect(found).toHaveLength(6); // 3 phases x 2 poles
    expect(b.stats.insulators).toBe(6);
    expect(new Set(found.map((i) => i.id)).size).toBe(6);
    for (const p of b.poles) {
      const arm = p.attachments.find((a) => a.kind === "crossarm")!;
      const ins = p.attachments.filter((a) => a.kind === "insulator");
      expect(ins).toHaveLength(3);
      // mounted on the arm, individually positioned, arm draws none itself
      expect(ins.every((a) => a.props.mount === "crossarm")).toBe(true);
      expect(ins.every((a) => a.props.crossarmId === arm.id)).toBe(true);
      expect(ins.map((a) => a.props.slot)).toEqual([0, 1, 2]);
      expect(arm.props.insulatorQty).toBe(0);
      expect(arm.props.armSlots).toBe(3);
    }
  });

  it("reuses insulators listed in the schedule instead of duplicating them", () => {
    const b = buildScheduleDesign(schedule({
      equipment: [
        { row: 1, poleNumber: "P1", name: "8' Crossarm", raw: {} },
        { row: 2, poleNumber: "P1", name: "Pin Insulator", raw: {} },
        { row: 3, poleNumber: "P1", name: "Pin Insulator", raw: {} },
      ] as never,
    }));
    const p1 = b.poles.find((p) => p.label === "P1")!;
    const ins = p1.attachments.filter((a) => a.kind === "insulator");
    expect(ins).toHaveLength(3);
    expect(ins.filter((a) => a.props.scheduleRow != null)).toHaveLength(2);
    expect(ins.every((a) => a.props.mount === "crossarm")).toBe(true);
    expect(new Set(ins.map((a) => a.props.slot)).size).toBe(3);
  });

  it("keeps armless schedule insulators as usable endpoints", () => {
    const b = buildScheduleDesign(schedule({
      conductors: [],
      equipment: [{ row: 1, poleNumber: "P1", name: "Post Insulator", raw: {} }] as never,
    }));
    const p1 = b.poles.find((p) => p.label === "P1")!;
    expect(p1.attachments.filter((a) => a.kind === "insulator")).toHaveLength(1);
    expect(b.stats.insulators).toBe(1);
  });

  it("respects per-insulator selection and drops only deselected ones", () => {
    const b = buildScheduleDesign(schedule());
    const all = collectScheduleInsulators(b.poles);
    const drop = [all[0]!.id, all[4]!.id];
    const res = applyInsulatorSelection(b.poles, b.spans, drop);
    expect(res.removed).toBe(2);
    const left = collectScheduleInsulators(res.poles);
    expect(left).toHaveLength(4);
    expect(left.some((i) => drop.includes(i.id))).toBe(false);
    expect(res.spans.every((s) => !drop.some((d) => s.fromRef === `ins:${d}` || s.toRef === `ins:${d}`))).toBe(true);
  });

  it("detects drawing insulators of any geometry and never merges two into one", () => {
    const fc = {
      type: "FeatureCollection",
      features: [
        { type: "Feature", geometry: { type: "Point", coordinates: [-80, 40] }, properties: { layer: "INSULATOR", attributes: {}, sourceId: "x" } },
        { type: "Feature", geometry: { type: "Point", coordinates: [-80.0001, 40] }, properties: { layer: "INSULATOR", attributes: {}, sourceId: "x" } },
        { type: "Feature", geometry: { type: "Polygon", coordinates: [[[-80, 40.001], [-80, 40.002], [-80.001, 40.002], [-80, 40.001]]] }, properties: { layer: "PIN INS", attributes: {} } },
        { type: "Feature", geometry: { type: "Point", coordinates: [-80, 40] }, properties: { layer: "POLE", attributes: {} } },
      ],
    } as unknown as FeatureCollection<Geometry, EngineeringFeatureProperties>;
    const poles = [
      { id: "n1", poleNumber: "P1", lat: 40, lng: -80 },
      { id: "n2", poleNumber: "P2", lat: 40.002, lng: -80 },
    ] as never;
    const det = detectDrawingInsulators(fc, poles);
    expect(det).toHaveLength(3);
    expect(new Set(det.map((d) => d.id)).size).toBe(3);
    expect(det.every((d) => d.poleId)).toBe(true);

    let n = 0;
    const map = attachmentsForDrawingInsulators(det.filter((d) => d.id !== det[1]!.id), () => `a${n++}`);
    const flat = [...map.values()].flat();
    expect(flat).toHaveLength(2);
    expect(new Set(flat.map((a) => a.id)).size).toBe(2);
    // stacked insulators on one pole stay distinguishable
    const onP1 = map.get("n1") ?? [];
    expect(new Set(onP1.map((a) => a.heightFromTop)).size).toBe(onP1.length);
  });
});
