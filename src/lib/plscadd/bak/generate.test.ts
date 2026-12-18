import { describe, expect, it } from "vitest";
import { existsSync, readFileSync } from "fs";
import { generateBak, embeddedDesign } from "./generate";
import { readBakFile, packBakStream } from "./container";
import { bakToDesign, readBakProject } from "./project";
import { exportBak } from "./export";

const FILE = "/mnt/user-uploads/devil.psi";
describe.skipIf(!existsSync(FILE))("backup export of a design made in POLE X PRO (devil.psi)", () => {
  const design = JSON.parse(readFileSync(FILE, "utf8")).design;
  it("export no longer requires an imported archive", async () => {
    const out = await exportBak(design.poles, design.spans, "devil");
    expect(out.generated).toBe(true); expect(out.name).toBe("devil.bak");
  });
  it("round-trips every pole, span and attribute without loss", async () => {
    const g = await generateBak(design.poles, design.spans, "devil");
    const back = await readBakFile(g.bytes);
    expect(packBakStream(back)).toEqual(packBakStream(g.archive));
    expect(embeddedDesign(back)).toEqual({ poles: design.poles, spans: design.spans });
  });
  it("writes 10 structures, their sections and state plane coordinates readable by the archive reader", async () => {
    const back = await readBakFile((await generateBak(design.poles, design.spans, "devil")).bytes);
    const pr = readBakProject(back);
    expect(pr.structures.map((s) => s.label)).toEqual(design.poles.map((p: { label: string }) => p.label));
    expect(pr.crs?.zone).toBe("1302");
    const d = bakToDesign(back, "t");
    expect(d.poles).toHaveLength(10);
    d.poles.forEach((p, i) => { expect(p.gpsLat).toBeCloseTo(design.poles[i].gpsLat, 6); expect(p.gpsLng).toBeCloseTo(design.poles[i].gpsLng, 6); expect(p.height_ft).toBe(40); expect(p.groundEmbed_ft).toBe(6); });
    const phases = d.spans.length; expect(phases).toBe(design.spans.length);
  });
});

import { describe as d2, it as i2, expect as e2 } from "vitest";
import { generateBak as gen2 } from "./generate";
d2("generated companion files", () => {
  i2("writes project, alignment, structure list, constraints, break lines and point file in the project folder", async () => {
    const pole = { id: "a", label: "P1", height_ft: 40, groundEmbed_ft: 6, layoutX_ft: 0, layoutZ_ft: 0, groundElevation_ft: 600, attachments: [], type: "wood" } as never;
    const g = await gen2([pole], [], "Demo");
    const names = g.archive.entries.map((e) => e.path);
    for (const ext of ["don", "num", "STR", "con", "brk", "xyz"]) e2(names).toContain(`C:\\POLEXPRO\\Demo\\Demo.${ext}`);
    e2(names).toContain("C:\\POLEXPRO\\Demo\\structure\\P1.stk");
    const xyz = g.archive.entries.find((e) => e.name === "Demo.xyz")!;
    e2(new DataView(xyz.payload.buffer, xyz.payload.byteOffset).getInt32(xyz.payload.indexOf(10) + 1 + 33, true)).toBe(100);
  });
});

d2("line-program compatibility of generated records", () => {
  const pole = (id: string, x: number) => ({ id, label: id, height_ft: 40, groundEmbed_ft: 6, layoutX_ft: x, layoutZ_ft: 0, groundElevation_ft: 600, type: "wood",
    attachments: [{ id: "i1", kind: "insulator", name: "Ins", heightFromTop: 1.5 }, { id: "i2", kind: "insulator", name: "Ins", heightFromTop: 1.5 }] }) as never;
  const span = { id: "s", fromPoleId: "A", toPoleId: "B", fromRef: "ins:i2", toRef: "ins:i1", size: "x", tension_lb: 1000, span_ft: 100 } as never;
  const txt = (g: Awaited<ReturnType<typeof gen2>>, n: string) => new TextDecoder("latin1").decode(g.archive.entries.find((e) => e.name === n)!.payload);
  i2("project file has circuit labels before the cable list and links spans to their attachment sets", async () => {
    const g = await gen2([pole("A", 0), pole("B", 100)], [span], "D"); const don = txt(g, "D.don");
    e2(don.indexOf("TYPE='CIRCUIT LABELS'")).toBeGreaterThan(0);
    e2(don.indexOf("TYPE='CIRCUIT LABELS'")).toBeLessThan(don.indexOf("TYPE='CABLE LIST'"));
    e2(don).toContain(" 863 2 0 0 ");
    e2(don).toContain("\n0 1 1 0 -1 1 0 0 0 -1\n");
  });
  i2("structure files carry the strength-definition trailer and one set per wire point", async () => {
    const stk = txt(await gen2([pole("A", 0)], [], "D"), "A.stk");
    e2(stk.split("\n")[5]).toBe("2"); e2(stk).toContain("TYPE='PRT FILE'"); e2(stk).toContain("TYPE='ANNOTATION'");
  });
  i2("point file ends each record with an empty descriptor before the inactive section", async () => {
    const p = (await gen2([pole("A", 0)], [], "D")).archive.entries.find((e) => e.name === "D.xyz")!.payload;
    const tail = new TextDecoder("latin1").decode(p).indexOf("TYPE='XYZ INACTIVE"); e2(tail - (p.indexOf(10) + 1)).toBe(39 + 1); e2(p[tail - 1]).toBe(0);
  });
});
