import { describe, expect, it } from "vitest";
import { listOrdinalEndpoints, pairEndpointsByPhaseOrdinal, planLegWiring } from "../autoWire";
import type { Attachment, PoleState } from "../types";

const makePole = (id: string, x: number): PoleState => {
  const arm: Attachment = {
    id: `${id}-arm`, kind: "crossarm", name: "Arm", heightFromTop: 1.5,
    rotation_deg: 0, tilt_deg: 0, mountingAngle_deg: 0,
    props: { size_ft: 8, insulatorQty: 3, phaseSpacing_in: 30, mountSide: "front" },
  };
  const insulators: Attachment[] = ["A", "B", "C"].map((phase, slot) => ({
    id: `${id}-${phase}`, kind: "insulator", name: `${phase} Insulator`, heightFromTop: 1.5,
    rotation_deg: 0, tilt_deg: 0, mountingAngle_deg: 0,
    props: { type: "Pin Insulator", mount: "crossarm", crossarmId: arm.id, slot, phase, conductorClass: "primary" },
  }));
  return {
    id, label: id, type: "wood", height_ft: 40, poleClass: "Class 4", species: "SP",
    groundEmbed_ft: 6, attachments: [arm, ...insulators], layoutX_ft: x, layoutZ_ft: 0,
  };
};

describe("insulator conductor endpoint integrity", () => {
  it("does not expose duplicate legacy slots when an arm has explicit insulators", () => {
    const endpoints = listOrdinalEndpoints(makePole("p1", 0));
    expect(endpoints).toHaveLength(3);
    expect(endpoints.every((endpoint) => endpoint.id.startsWith("ins:"))).toBe(true);
  });

  it("pairs A/B/C only with the same phase and creates no duplicates", () => {
    const from = makePole("p1", 0);
    const to = makePole("p2", 200);
    const pairs = pairEndpointsByPhaseOrdinal(from, to, "primary");
    expect(pairs.map((pair) => pair.phase)).toEqual(["A", "B", "C"]);
    expect(new Set(pairs.map((pair) => `${pair.fromRef}>${pair.toRef}`)).size).toBe(3);

    let next = 0;
    const first = planLegWiring({ fromPole: from, toPole: to, networks: ["primary"], existing: [], uid: () => `s${next++}` });
    const second = planLegWiring({ fromPole: from, toPole: to, networks: ["primary"], existing: first.created, uid: () => `s${next++}` });
    expect(first.created).toHaveLength(3);
    expect(second.created).toHaveLength(0);
    expect(second.modified).toHaveLength(3);
  });
});