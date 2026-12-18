import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { parseXml, serializeXml } from "../xml";
import { getAttr, parsePplxDocument, readAttributeMap, sceneOf, walkNodes } from "../pplx-dom";
import { importPplxProject, isSyntheticEndpoint } from "../pplx-import";
import { exportPplxProject } from "../pplx-export";
import { isOcalcPplx } from "../index";
import { chunkCatalogXml } from "../catalog-chunk";
import { parseCatalogChunk } from "../catalog-parse";
import { createMemoryLookup, dedupeCatalogItems, resolveCatalogRefs, type CatalogItem, type CatalogRef } from "../catalog";

const SAMPLE = readFileSync(join(__dirname, "fixtures/ocalc-sample.pplx"), "utf8");

describe("xml core", () => {
  it("round-trips attributes, nesting and text", () => {
    const src = `<?xml version="1.0"?><a x="1"><b n="two">text &amp; more</b><c /></a>`;
    const doc = parseXml(src);
    const out = serializeXml(doc);
    const again = parseXml(out);
    expect(again.root.name).toBe("a");
    expect(again.root.attrs[0]).toEqual({ name: "x", value: "1" });
    const b = again.root.children.find((c) => c.type === "element" && c.name === "b");
    expect(b && b.type === "element" && b.children[0]!.type === "text" && b.children[0].text).toBe("text & more");
  });
});

describe("pplx import", () => {
  it("detects OCalc files", () => {
    expect(isOcalcPplx(SAMPLE)).toBe(true);
    expect(isOcalcPplx('{"schema":"pplx"}')).toBe(false);
  });

  it("maps poles onto the existing PoleSight model", () => {
    const project = importPplxProject(SAMPLE);
    const real = project.poles.filter((p) => !isSyntheticEndpoint(p.id));
    expect(real.length).toBeGreaterThan(0);
    for (const pole of real) {
      expect(pole.id).toBeTruthy();
      expect(pole.height_ft).toBeGreaterThan(0);
      expect(["wood", "concrete", "steel", "iron"]).toContain(pole.type);
    }
    expect(project.links.filter((l) => l.objectType === "pole").length).toBe(real.length);
  });

  it("keeps the source document verbatim enough to re-parse", () => {
    const project = importPplxProject(SAMPLE);
    const doc = parsePplxDocument(project.sourceXml);
    expect(walkNodes(doc).length).toBe(walkNodes(parsePplxDocument(SAMPLE)).length);
  });

  it("collects catalog references with GUIDs", () => {
    const project = importPplxProject(SAMPLE);
    expect(project.catalogRefs.length).toBeGreaterThan(0);
    expect(project.catalogRefs.some((r) => !!r.guid)).toBe(true);
  });
});

describe("pplx round trip", () => {
  it("preserves every node and GUID through import → export", () => {
    const project = importPplxProject(SAMPLE);
    const out = exportPplxProject({
      source: { sourceXml: project.sourceXml, links: project.links },
      poles: project.poles,
      spans: project.spans,
    });

    const before = parsePplxDocument(SAMPLE);
    const after = parsePplxDocument(out.xml);
    const beforeNodes = walkNodes(before);
    const afterNodes = walkNodes(after);
    expect(afterNodes.length).toBe(beforeNodes.length);

    const guids = (nodes: typeof beforeNodes) =>
      new Set(nodes.map((n) => getAttr(n.element, "Guid")).filter(Boolean) as string[]);
    expect([...guids(afterNodes)].sort()).toEqual([...guids(beforeNodes)].sort());
  });

  it("preserves attributes PoleSight does not display", () => {
    const project = importPplxProject(SAMPLE);
    const out = exportPplxProject({
      source: { sourceXml: project.sourceXml, links: project.links },
      poles: project.poles,
      spans: project.spans,
    });
    const before = readAttributeMap(sceneOf(parsePplxDocument(SAMPLE)));
    const after = readAttributeMap(sceneOf(parsePplxDocument(out.xml)));
    for (const [k, v] of Object.entries(before)) expect(after[k]).toBe(v);
  });

  it("writes user edits back into the original nodes", () => {
    const project = importPplxProject(SAMPLE);
    const target = project.poles.find((p) => !isSyntheticEndpoint(p.id))!;
    const edited = project.poles.map((p) =>
      p.id === target.id ? { ...p, label: "EDITED-101", height_ft: 55, poleClass: "2" } : p,
    );
    const out = exportPplxProject({
      source: { sourceXml: project.sourceXml, links: project.links },
      poles: edited,
      spans: project.spans,
    });
    const after = parsePplxDocument(out.xml);
    const node = walkNodes(after).find((n) => getAttr(n.element, "Guid") === target.id)!;
    expect(getAttr(node.element, "Pole Number")).toBe("EDITED-101");
    expect(Number(getAttr(node.element, "LengthInInches"))).toBe(660);
    expect(getAttr(node.element, "Class")).toBe("2");
  });

  it("re-imports its own export to the same pole/span counts", () => {
    const first = importPplxProject(SAMPLE);
    const out = exportPplxProject({
      source: { sourceXml: first.sourceXml, links: first.links },
      poles: first.poles,
      spans: first.spans,
    });
    const second = importPplxProject(out.xml);
    expect(second.poles.length).toBe(first.poles.length);
    expect(second.spans.length).toBe(first.spans.length);
  });

  it("exports a PoleSight-native project without any source document", () => {
    const out = exportPplxProject({
      source: null,
      projectName: "Native project",
      poles: [
        {
          id: "p1",
          label: "P-1",
          type: "wood",
          height_ft: 40,
          poleClass: "4",
          species: "southern-pine",
          groundEmbed_ft: 6,
          attachments: [],
          layoutX_ft: 0,
        },
      ],
      spans: [],
    });
    const doc = parsePplxDocument(out.xml);
    const pole = walkNodes(doc).find((n) => n.tag === "WoodPole")!;
    expect(getAttr(pole.element, "Pole Number")).toBe("P-1");
    expect(Number(getAttr(pole.element, "LengthInInches"))).toBe(480);
  });
});

describe("master catalog layer", () => {
  const catalogXml = `<PPLCatalog>
    <WoodPole><ATTRIBUTES>
      <VALUE NAME="Guid" TYPE="String">aaa-111</VALUE>
      <VALUE NAME="Description" TYPE="String">40-4 Southern Pine</VALUE>
    </ATTRIBUTES></WoodPole>
    <Insulator><ATTRIBUTES>
      <VALUE NAME="Guid" TYPE="String">bbb-222</VALUE>
      <VALUE NAME="Description" TYPE="String">Pin 15kV</VALUE>
    </ATTRIBUTES></Insulator>
  </PPLCatalog>`;

  it("chunks a catalog into well-formed fragments", () => {
    const { rootTag, chunks } = chunkCatalogXml(catalogXml, { targetChars: 1 });
    expect(rootTag).toBe("PPLCatalog");
    expect(chunks.length).toBeGreaterThan(0);
    const items = chunks.flatMap((c) => parseCatalogChunk(c.xml, rootTag));
    expect(items.map((i) => i.guid).sort()).toEqual(["aaa-111", "bbb-222"]);
  });

  it("resolves by guid and reports unresolved refs without altering data", async () => {
    const items = parseCatalogChunk(catalogXml.replace(/<\/?PPLCatalog>/g, ""));
    const lookup = createMemoryLookup(items);
    const refs: CatalogRef[] = [
      { path: "a", tag: "WoodPole", kind: "pole", attribute: "Guid", guid: "aaa-111" },
      { path: "b", tag: "Insulator", kind: "insulator", attribute: "Type", name: "Pin 15kV" },
      { path: "c", tag: "Span", kind: "cable", attribute: "Type", name: "Nowhere" },
    ];
    const res = await resolveCatalogRefs(refs, lookup);
    expect(res[0]!.status).toBe("resolved");
    expect(res[0]!.matchedBy).toBe("guid");
    expect(res[1]!.status).toBe("resolved");
    expect(res[2]!.status).toBe("unresolved");
    expect(res[2]!.message).toMatch(/kept unchanged/);
  });
});

describe("catalog spec + duplicate matching", () => {
  const poleItem = (guid: string, over: Record<string, string> = {}): CatalogItem => ({
    guid,
    kind: "WoodPole",
    attributes: {
      Class: "4",
      LengthInInches: "480",
      Species: "SOUTHERN PINE",
      "Species Code": "NESC Standard",
      DescriptionOverride: over["DescriptionOverride"] ?? "",
      ...over,
    },
  });

  it("resolves nameless catalog entries by spec", async () => {
    const lookup = createMemoryLookup([poleItem("g1"), poleItem("g2", { Class: "2" })]);
    const refs: CatalogRef[] = [
      {
        path: "p",
        tag: "WoodPole",
        kind: "pole",
        attribute: "Class",
        spec: { Class: "4", LengthInInches: "480", Species: "SOUTHERN PINE", "Species Code": "NESC Standard" },
      },
    ];
    const [res] = await resolveCatalogRefs(refs, lookup);
    expect(res!.status).toBe("resolved");
    expect(res!.matchedBy).toBe("spec");
    expect(res!.item!.guid).toBe("g1");
  });

  it("collapses catalog duplicates that differ only in placement attributes", async () => {
    const items = [
      poleItem("g1", { DescriptionOverride: "A1.01" }),
      poleItem("g2", { DescriptionOverride: "C1.11" }),
    ];
    expect(dedupeCatalogItems(items).length).toBe(1);
    const lookup = createMemoryLookup(items);
    const [res] = await resolveCatalogRefs(
      [{ path: "p", tag: "WoodPole", kind: "pole", attribute: "Class", spec: { Class: "4" } }],
      lookup,
    );
    expect(res!.status).toBe("resolved");
    expect(res!.message).toMatch(/collapsed/);
  });

  it("stays ambiguous when candidates are genuinely different parts", async () => {
    const lookup = createMemoryLookup([
      poleItem("g1", { Weight: "50" }),
      poleItem("g2", { Weight: "53" }),
    ]);
    const [res] = await resolveCatalogRefs(
      [{ path: "p", tag: "WoodPole", kind: "pole", attribute: "Class", spec: { Class: "4" } }],
      lookup,
    );
    expect(res!.status).toBe("ambiguous");
    expect(res!.message).toMatch(/original PPLX data kept/);
  });
});
