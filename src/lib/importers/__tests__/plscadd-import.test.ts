// @vitest-environment jsdom
// PLS-CADD KMZ/KML importer: detection, recursive folder walk, balloon
// attribute parsing, asset classification, elevation preservation.

import { describe, expect, it } from "vitest";
import { parsePlsCaddKml, isPlsCaddKml, parseBalloonAttributes, parseSectionFolder } from "../plscadd";
import type { PlsCaddModel } from "../plscadd";

const KML = `<?xml version="1.0" encoding="UTF-8"?>
<kml xmlns="http://www.opengis.net/kml/2.2"><Document>
<name>CL_DB.xyz</name>
<description>PLS-CADD Version 21.01</description>
<Style id="structInfo1"><BalloonStyle><text><![CDATA[
<table><tr><td>Structure #79</td></tr><tr><td>ht=34.00 ele=1291.46</td></tr></table>]]></text></BalloonStyle></Style>
<Style id="sectionInfo1"><BalloonStyle><text><![CDATA[
<table><tr><td>Voltage: 69kV</td></tr><tr><td>Cable: tulip_aac</td></tr>
<tr><td>Catenary (ft): 4300.5</td></tr><tr><td>Horiz. Tension (lbs): 2850</td></tr></table>]]></text></BalloonStyle></Style>
<Folder><name>Structure locations</name>
  <Placemark><name>79</name><styleUrl>#structInfo1</styleUrl>
    <Point><altitudeMode>absolute</altitudeMode><coordinates>-98.100000,30.200000,393.6</coordinates></Point></Placemark>
  <Placemark><name>86</name>
    <Point><altitudeMode>absolute</altitudeMode><coordinates>-98.101000,30.200500,395.0</coordinates></Point></Placemark>
</Folder>
<Folder><name>PLS-CADD Model</name>
  <Folder><name>Structure '79'</name>
    <Placemark><name>shaft</name><LineString><altitudeMode>absolute</altitudeMode>
      <coordinates>-98.100000,30.200000,393.6 -98.100000,30.200000,404.0</coordinates></LineString></Placemark>
    <Placemark><name>arm</name><Polygon><outerBoundaryIs><LinearRing><altitudeMode>absolute</altitudeMode>
      <coordinates>-98.100020,30.200000,403.0 -98.099980,30.200000,403.0 -98.099980,30.200002,403.1 -98.100020,30.200002,403.1 -98.100020,30.200000,403.0</coordinates>
      </LinearRing></outerBoundaryIs></Polygon></Placemark>
    <Placemark><name>string</name><LineString><altitudeMode>absolute</altitudeMode>
      <coordinates>-98.100015,30.200000,403.0 -98.100015,30.200000,401.5</coordinates></LineString></Placemark>
    <Placemark><name>down guy</name><LineString><altitudeMode>absolute</altitudeMode>
      <coordinates>-98.100000,30.200000,402.0 -98.100120,30.200000,393.6</coordinates></LineString></Placemark>
    <Placemark><name>Transformer 25kVA</name><Point><altitudeMode>absolute</altitudeMode>
      <coordinates>-98.100005,30.200001,398.0</coordinates></Point></Placemark>
  </Folder>
</Folder>
<Folder><name>Section #1, 69kV, 'tulip_aac', from Str. #79 Set 1 'COND' to Str. #86 Set 1 'COND', Section at Maximum Operating 'Max Sag RS'</name>
  <Placemark><name>Section #1</name><styleUrl>#sectionInfo1</styleUrl>
    <MultiGeometry><LineString><altitudeMode>absolute</altitudeMode>
      <coordinates>-98.100000,30.200000,403.0 -98.100500,30.200250,399.2 -98.101000,30.200500,404.0</coordinates>
    </LineString></MultiGeometry></Placemark>
</Folder>
<Folder><name>Section #2, 69kV, 'shield', from Str. #79 Set 2 'N' to Str. #86 Set 2 'N', Section at Maximum Operating 'Max Sag RS'</name>
  <Placemark><name>Section #2</name><LineString><altitudeMode>absolute</altitudeMode>
    <coordinates>-98.100000,30.200000,404.0 -98.101000,30.200500,405.0</coordinates></LineString></Placemark>
</Folder>
</Document></kml>`;

async function load(): Promise<PlsCaddModel> {
  const res = await parsePlsCaddKml(new File([KML], "pls.kml"), KML);
  const model = (res.metadata as { plscadd: PlsCaddModel }).plscadd;
  expect(res.sourceCrs).toBe("EPSG:4326");
  return model;
}

describe("PLS-CADD importer", () => {
  it("detects PLS-CADD authored KML", () => {
    expect(isPlsCaddKml(KML)).toBe(true);
    expect(isPlsCaddKml("<kml><Document><name>hand made</name></Document></kml>")).toBe(false);
  });

  it("classifies structures, members, conductors and shield wires", async () => {
    const m = await load();
    const t = m.report.counts;
    expect(t.structure).toBe(2);
    expect(t.conductor).toBeGreaterThanOrEqual(1);
    expect(t.groundwire).toBeGreaterThanOrEqual(1);
    expect(t.crossarm).toBeGreaterThanOrEqual(1);
    expect(t.insulator).toBeGreaterThanOrEqual(1);
    expect(t.guy).toBeGreaterThanOrEqual(1);
    expect(t.transformer).toBe(1);
    expect(t.attachment).toBeGreaterThanOrEqual(4);
  });

  it("keeps elevations and altitudeMode, never flattening to 2D", async () => {
    const m = await load();
    const cond = m.assets.find((a) => a.type === "conductor")!;
    const line = cond.geometries.find((g) => g.kind === "LineString")!;
    expect(line.altitudeMode).toBe("absolute");
    expect(line.coordinates).toHaveLength(3);
    expect(line.coordinates.every((c) => c.length === 3)).toBe(true);
    expect(line.coordinates[1][2]).toBeCloseTo(399.2, 5);
  });

  it("carries PLS-CADD balloon attributes onto assets", async () => {
    const m = await load();
    const cond = m.assets.find((a) => a.type === "conductor")!;
    expect(cond.section?.cable).toBe("tulip_aac");
    expect(cond.section?.fromStructure).toBe("79");
    expect(cond.section?.toStructure).toBe("86");
    expect(cond.section?.voltage_kV).toBe(69);
    expect(String(cond.attributes["Catenary (ft)"] ?? "")).toContain("4300.5");
    const str = m.assets.find((a) => a.type === "structure" && a.name === "79")!;
    expect(String(str.attributes.ht ?? "")).toContain("34");
  });

  it("preserves the original folder hierarchy", async () => {
    const m = await load();
    const names: string[] = [];
    const walk = (ns: typeof m.tree) => ns.forEach((n) => { names.push(n.name); walk(n.children); });
    walk(m.tree);
    expect(names.some((n) => n === "Structure locations")).toBe(true);
    expect(names.some((n) => n === "PLS-CADD Model")).toBe(true);
    expect(names.some((n) => n === "Structure '79'")).toBe(true);
    expect(names.some((n) => n.startsWith("Section #1"))).toBe(true);
  });

  it("gives every asset a map feature with layer, type and attributes", async () => {
    const res = await parsePlsCaddKml(new File([KML], "pls.kml"), KML);
    const model = (res.metadata as { plscadd: PlsCaddModel }).plscadd;
    expect(res.featureCollection.features.length).toBe(model.assets.length);
    for (const f of res.featureCollection.features) {
      expect(f.properties.plsAssetType).toBeTruthy();
      expect(f.properties.attributes.folderPath).toBeDefined();
    }
    expect(res.layers.length).toBeGreaterThan(3);
  });

  it("parses section folder names and balloon tables", () => {
    const info = parseSectionFolder("Section #7, 138kV, 'drake', from Str. #12 Set 1 'COND' to Str. #13 Set 1 'COND', Section at Maximum Operating 'Max Sag RS'");
    expect(info).toMatchObject({ sectionNo: "7", voltage_kV: 138, cable: "drake", fromStructure: "12", toStructure: "13", setName: "COND" });
    const attrs = parseBalloonAttributes("<table><tr><td>Voltage: 69kV</td></tr><tr><td>ht=34.00 ele=1291.46</td></tr></table>");
    expect(attrs.Voltage).toBe("69kV");
    expect(attrs.ht).toBe(34);
  });
});
