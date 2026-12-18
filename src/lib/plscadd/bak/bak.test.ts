import { describe, it, expect } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import { readBakFile, writeBakFile, packBakStream, parseBakStream } from "./container";
import { bakToDesign } from "./project";

const FILE = "/mnt/user-uploads/MCCARTY_RTL_7-21.bak";
const real = existsSync(FILE) ? it : it.skip;

describe("backup archive", () => {
  it("rejects files without the backup header", () => {
    expect(() => parseBakStream(new TextEncoder().encode("hello"))).toThrow(/backup header/);
  });
  real("round-trips the inner stream byte-for-byte", async () => {
    const buf = readFileSync(FILE);
    const a = await readBakFile(new Uint8Array(buf));
    expect(a.entries.length).toBe(42);
    const again = await readBakFile(await writeBakFile(a));
    const x = packBakStream(a), y = packBakStream(again);
    expect(y.length).toBe(x.length);
    expect(Buffer.from(y).equals(Buffer.from(x))).toBe(true);
    expect(again.entries.map((e) => e.path)).toEqual(a.entries.map((e) => e.path));
  });
  real("restores the 4 structures at their stations with steel pole length 45 ft", async () => {
    const a = await readBakFile(new Uint8Array(readFileSync(FILE)));
    const d = bakToDesign(a, "t");
    expect(d.project.structures.map((s) => s.station_ft)).toEqual([0, 206.74, 506.7405, 1214.2]);
    expect(d.project.pis[0]).toEqual({ x: 2296965.5299999997951090, y: 13851551.2820000015199184, z: 628.3018887732777102 });
    const steel = d.poles.filter((p) => p.attributes?.structureRole === "Distribution");
    expect(d.poles.filter((p) => p.attributes?.structureRole === "Transmission").every((p) => p.type === "steel")).toBe(true);
    expect(steel[0].attachments.filter((x) => x.kind === "guy").map((x) => Math.round(Number(x.props.leadLength_ft)))).toEqual([30, 25, 30]);
    expect(steel[0].attachments.find((x) => x.kind === "crossarm")?.props.size_ft).toBeCloseTo(8, 2);
    expect(steel.length).toBe(2);
    expect(steel[0].height_ft).toBeCloseTo(45, 3);
    expect(steel[0].groundEmbed_ft).toBeCloseTo(6.5, 3);
    expect(d.poles[0].groundElevation_ft).toBeCloseTo(628.3018887732777, 9);
    expect(d.spans.map((s) => s.size)).toEqual(["336 ACSR", "795 ACSR", "336 ACSR", "336 ACSR", "336 ACSR", "795 ACSR", "795 ACSR", "795 ACSR"]);
    // Every imported wire lands on a real attachment point at both ends.
    expect(d.spans.every((s) => s.fromRef && s.toRef)).toBe(true);
    expect(d.spans[1].fromRef).toBe("ins:2-insulator-6"); // shield wire on TRANS 1 shield clamp
    console.log(d.poles.map((p) => [p.label, p.height_ft, p.gpsLat, p.gpsLng]), d.warnings);
  });
});

import { resolveCrossarmFrame } from "@/lib/pole-assembly/mount-geometry";
describe("transmission phase arms", () => {
  it("run one-sided from the pole to the recorded offsets", async () => {
    const { readFileSync, existsSync } = await import("fs");
    const f = "/mnt/user-uploads/MCCARTY_RTL_7-21-2.bak";
    if (!existsSync(f)) return;
    const { readBakFile } = await import("./container");
    const { bakToDesign } = await import("./project");
    const d = bakToDesign(await readBakFile(new Uint8Array(readFileSync(f))), "t");
    const t1 = d.poles.find((p) => p.label === "TRANS 1")!;
    const arms = t1.attachments.filter((a) => a.kind === "crossarm");
    expect(t1.height_ft).toBe(108); expect(t1.groundEmbed_ft).toBe(12);
    expect(arms.map((a) => a.props.size_ft)).toEqual([5.73, 6.89, 6.74]);
    expect(arms.map((a) => a.heightFromTop)).toEqual([13.12, 23.25, 34.51]);
    const t2 = d.poles.find((p) => p.label === "TRANS 2")!;
    expect(t2.height_ft).toBe(85.5); expect(t2.groundEmbed_ft).toBe(9.5);
    const a2 = t2.attachments.filter((a) => a.kind === "crossarm");
    expect(a2.map((a) => [a.props.size_ft, a.props.armCenterOffset_ft, a.heightFromTop])).toEqual([[16, 0, 12.75]]);
    expect(t2.attachments.filter((a) => /^Phase \d insulator/.test(a.name)).map((a) => a.props.offsetX_ft)).toEqual([-8, 0, 8]);
    const fr = resolveCrossarmFrame(arms[0], 96, "steel");
    expect(fr.center.x - fr.length / 2).toBeCloseTo(-5.73, 1);
  });
});
